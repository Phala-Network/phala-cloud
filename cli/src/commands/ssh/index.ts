import { spawn } from "node:child_process";
import { CvmIdSchema } from "@phala/cloud";
import chalk from "chalk";
import { composeHasSshUserCaKeys } from "@/src/commands/deploy/dev-box";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClientWithAuth } from "@/src/lib/client";
import { logger } from "@/src/utils/logger";
import {
	getOrIssueCvmSshCertificate,
	getSshPublicKey,
	resolveSshIdentityPath,
} from "@/src/utils/ssh-certificates";
import {
	buildHostname,
	buildSshOptions,
	normalizeCvmInfo,
	CvmNotRunningError,
	checkLibreSSLEd25519Compatibility,
	fetchCvmInfo,
	findDefaultSshKey,
	hasSshAccess,
	isLegacyDevOs,
	NoGatewayError,
	parseGatewayDomain,
	selectPort,
	shellEscape,
} from "@/src/utils/ssh-utils";
import {
	type SshCommandInput,
	sshCommandMeta,
	sshCommandSchema,
} from "./command";

/**
 * Check if pass-through args contain blocked options
 * Currently only -o ProxyCommand is blocked as it would break the TLS gateway connection
 */
function containsBlockedOption(args: string[]): string | null {
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		// Check -o ProxyCommand=...
		if (arg === "-o" && i + 1 < args.length) {
			const nextArg = args[i + 1];
			if (nextArg.toLowerCase().startsWith("proxycommand")) {
				return "-o ProxyCommand";
			}
		}
		// Check -oProxyCommand=... (combined form)
		if (arg.toLowerCase().startsWith("-oproxycommand")) {
			return "-o ProxyCommand";
		}
	}
	return null;
}

async function runSshCommand(
	input: SshCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		// Get CVM ID from context (already resolved with priority: interactive > --cvm-id > phala.toml)
		if (!context.cvmId) {
			context.fail(
				"No CVM ID provided. Either pass a CVM ID as argument or configure it in phala.toml.",
			);
			return 1;
		}

		const { cvmId } = CvmIdSchema.parse(context.cvmId);

		// Check for blocked options in pass-through args
		const passThroughArgs = input["--"] ?? [];
		const blockedOption = containsBlockedOption(passThroughArgs);
		if (blockedOption) {
			logger.error(
				`${blockedOption} is not allowed as it would break the TLS gateway connection.`,
			);
			return 1;
		}

		// Resolve gateway domain and port from config hierarchy
		const configGatewayDomain =
			input.gatewayDomain ?? context.projectConfig.gateway_domain;
		const requestedPort =
			input.port !== "443"
				? input.port
				: (context.projectConfig.gateway_port?.toString() ?? "443");

		let instanceId = cvmId.startsWith("app_") ? cvmId.slice(4) : cvmId;
		let gatewayDomain = configGatewayDomain;
		let stableCvmId = instanceId;
		let certificateFile: string | undefined;
		let certificatePrincipal: string | undefined;
		let currentInstanceId: string | undefined;
		let legacyDevOs = false;

		// Preserve the no-API gateway override for legacy CVMs. Automatic
		// certificate detection needs the deployed compose; --certificate opts
		// into that API lookup even when --gateway is supplied.
		if (!configGatewayDomain || input.certificate) {
			try {
				const { client, auth } = await getClientWithAuth(context);
				if (!configGatewayDomain) {
					const cvmInfo = await fetchCvmInfo(client, cvmId);
					instanceId = cvmInfo.appId;
					stableCvmId = cvmInfo.stableCvmId;
					currentInstanceId = cvmInfo.currentInstanceId;
					legacyDevOs = isLegacyDevOs(cvmInfo);
					gatewayDomain = cvmInfo.gatewayDomain;
					if (!hasSshAccess(cvmInfo)) {
						logger.warn(
							"This CVM has no SSH access enabled. SSH access may not be available.",
						);
					}
				} else {
					const cvmInfo = normalizeCvmInfo(
						await client.getCvmInfo({ id: cvmId }),
						cvmId,
					);
					if (cvmInfo.status !== "running") {
						throw new CvmNotRunningError(cvmInfo.status ?? "unknown", cvmId);
					}
					stableCvmId = cvmInfo.stableCvmId;
					instanceId = cvmInfo.appId;
					currentInstanceId = cvmInfo.currentInstanceId;
					legacyDevOs = isLegacyDevOs(cvmInfo);
				}

				if (legacyDevOs && input.certificate) {
					throw new Error(
						"SSH certificates are not supported by the dstack 0.5 legacy dev OS.",
					);
				}
				const certificateMode = legacyDevOs
					? false
					: composeHasSshUserCaKeys(
							(await client.getCvmComposeFile({ id: cvmId }))
								.docker_compose_file ?? "",
						);

				if (input.certificate && !certificateMode) {
					throw new Error(
						"This CVM compose does not declare SSH_USER_CA_KEYS on a dev-box service.",
					);
				}
				if (certificateMode) {
					const passThroughIdentity = findIdentityArgument(
						passThroughArgs,
						true,
					);
					const selectedIdentity = passThroughIdentity ?? findDefaultSshKey();
					if (!selectedIdentity) {
						throw new Error(
							"No SSH private key found. Specify one with -- -i <private-key> or generate one with ssh-keygen.",
						);
					}
					const identityPath = resolveSshIdentityPath(selectedIdentity);
					const publicKey = getSshPublicKey(identityPath);
					const credential = auth.apiKey ?? auth.bearerToken;
					if (!credential) throw new Error("No API credential is available.");
					const issued = await getOrIssueCvmSshCertificate({
						client,
						cvmId,
						stableCvmId,
						issuanceAppId: instanceId,
						currentInstanceId,
						publicKey,
						apiBaseUrl: auth.baseURL,
						workspace: auth.workspace ?? auth.profileName,
						credential,
					});
					certificateFile = issued.certificateFile;
					certificatePrincipal = issued.certificate.principal;
				}
			} catch (error) {
				context.failWithError(error, {
					operation: input.certificate
						? "SSH certificate connect"
						: "SSH connect",
					debug: Boolean((input as { debug?: boolean }).debug),
					guidance:
						error instanceof CvmNotRunningError
							? "Please start the CVM first using: phala cvms start"
							: undefined,
				});
				return 1;
			}
		}

		if (!gatewayDomain) {
			context.failWithError(new NoGatewayError(cvmId), {
				operation: "SSH connect",
				debug: Boolean((input as { debug?: boolean }).debug),
			});
			return 1;
		}

		const gateway = parseGatewayDomain(gatewayDomain);
		const port = selectPort(requestedPort, gateway.port);
		const hostname = buildHostname(
			certificatePrincipal ?? instanceId,
			gateway.host,
		);

		const passThroughIdentity = findIdentityArgument(passThroughArgs);
		const selectedIdentity = passThroughIdentity ?? findDefaultSshKey();
		if (selectedIdentity) {
			checkLibreSSLEd25519Compatibility(
				resolveSshIdentityPath(selectedIdentity),
			);
		}

		if (input.verbose) {
			logger.info(`Connecting to ${chalk.cyan(hostname)}:${port}...`);
		}

		// Build SSH arguments
		// SSH format: ssh [options] destination [command]
		// We need to split pass-through into options vs command
		const sshOptions = buildSshOptions(input.verbose, input.timeout, hostname);
		const { options: ptOptions, command: ptCommand } =
			splitPassThroughArgs(passThroughArgs);

		const finalArgs: string[] = [];
		if (input.verbose) {
			finalArgs.push("-v");
		}
		finalArgs.push(...sshOptions);
		if (certificateFile) {
			if (!passThroughIdentity && selectedIdentity) {
				finalArgs.push("-i", resolveSshIdentityPath(selectedIdentity));
			}
			finalArgs.push(
				"-o",
				`CertificateFile=${certificateFile}`,
				"-o",
				"IdentitiesOnly=yes",
			);
		}
		finalArgs.push("-p", port, ...ptOptions, `root@${hostname}`, ...ptCommand);

		// Dry run: print the command and exit
		if (input.dryRun) {
			const escapedArgs = finalArgs.map((arg) => shellEscape(arg));
			context.stdout.write(`ssh ${escapedArgs.join(" ")}\n`);
			return 0;
		}

		// Spawn SSH process
		const ssh = spawn("ssh", finalArgs, { stdio: "inherit" });

		// Handle process errors
		ssh.on("error", (error) => {
			logger.break();
			logger.error(`SSH connection failed: ${error.message}`);
		});

		// Handle process exit
		return new Promise<number>((resolve) => {
			ssh.on("close", (code) => {
				logger.break();
				if (code === 0) {
					logger.success("Connection closed");
					resolve(0);
				} else {
					logger.error(`Connection failed with code ${code}`);
					if (code === 255) {
						const shownId =
							context.cvmId?.id ??
							context.cvmId?.app_id ??
							context.cvmId?.uuid ??
							context.cvmId?.instance_id ??
							context.cvmId?.name ??
							"<cvm-id>";
						logger.info(
							`If this was an authentication failure, check authorized keys with: phala ssh-keys show ${shownId}`,
						);
					}
					resolve(code ?? 1);
				}
			});
		});
	} catch (error) {
		logger.error("Failed to connect via SSH");
		if (error instanceof Error) {
			logger.error(error.message);
		} else {
			logger.error(String(error));
		}
		return 1;
	}
}

/**
 * Split pass-through args into SSH options and remote command
 * SSH options start with - and some take arguments
 */
function findIdentityArgument(
	args: string[],
	requireSingleIdentity = false,
): string | undefined {
	const { options } = splitPassThroughArgs(args);
	const identities: string[] = [];
	for (let index = 0; index < options.length; index += 1) {
		const argument = options[index];
		if (argument === "-i") {
			const identity = options[index + 1];
			if (!identity || identity.startsWith("-")) {
				throw new Error("SSH option -i requires a private-key path.");
			}
			identities.push(identity);
			index += 1;
		} else if (argument.startsWith("-i") && argument.length > 2) {
			identities.push(argument.slice(2));
		} else if (argument === "-o") {
			const value = options[index + 1];
			if (!value) throw new Error("SSH option -o requires a value.");
			const identity = parseIdentityFileOption(value);
			if (identity !== undefined) identities.push(identity);
			index += 1;
		} else if (argument.toLowerCase().startsWith("-o")) {
			const identity = parseIdentityFileOption(argument.slice(2));
			if (identity !== undefined) identities.push(identity);
		}
	}
	if (requireSingleIdentity && identities.length > 1) {
		throw new Error(
			"Certificate mode supports one SSH identity per connection.",
		);
	}
	return identities[0];
}

function parseIdentityFileOption(value: string): string | undefined {
	const separator = value.indexOf("=");
	const name = (
		separator === -1
			? value.trim().split(/\s+/, 1)[0]
			: value.slice(0, separator)
	).trim();
	if (name.toLowerCase() !== "identityfile") return undefined;
	const identity =
		separator === -1
			? value.trim().slice(name.length).trim()
			: value.slice(separator + 1).trim();
	if (!identity) {
		throw new Error("SSH option IdentityFile requires a private-key path.");
	}
	return identity;
}

function splitPassThroughArgs(args: string[]): {
	options: string[];
	command: string[];
} {
	const options: string[] = [];
	const command: string[] = [];

	// SSH options that take an argument
	const optionsWithArg = new Set([
		"-b",
		"-c",
		"-D",
		"-E",
		"-e",
		"-F",
		"-I",
		"-i",
		"-J",
		"-L",
		"-l",
		"-m",
		"-O",
		"-o",
		"-P",
		"-p",
		"-R",
		"-S",
		"-W",
		"-w",
	]);

	let i = 0;
	let inCommand = false;

	while (i < args.length) {
		const arg = args[i];

		if (inCommand) {
			command.push(arg);
			i++;
			continue;
		}

		if (arg.startsWith("-")) {
			options.push(arg);
			// Check if this option takes an argument
			// Handle both -o value and -ovalue forms
			const optFlag = arg.length === 2 ? arg : arg.slice(0, 2);
			if (
				optionsWithArg.has(optFlag) &&
				arg.length === 2 &&
				i + 1 < args.length
			) {
				// Option takes argument and it's separate (e.g., -o ProxyCommand)
				i++;
				options.push(args[i]);
			}
			i++;
		} else {
			// First non-option argument starts the command
			inCommand = true;
			command.push(arg);
			i++;
		}
	}

	return { options, command };
}

export const sshCommand = defineCommand({
	path: ["ssh"],
	meta: sshCommandMeta,
	schema: sshCommandSchema,
	handler: runSshCommand,
});

export default sshCommand;
