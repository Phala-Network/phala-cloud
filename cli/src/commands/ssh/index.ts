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
	sshCertificateFileOption,
} from "@/src/utils/ssh-certificates";
import {
	buildHostname,
	buildSshOptions,
	CvmNotRunningError,
	checkLibreSSLEd25519Compatibility,
	fetchCvmInfo,
	findDefaultSshKey,
	hasSshAccess,
	isLegacyDevOs,
	NoGatewayError,
	normalizeCvmInfo,
	parseGatewayDomain,
	selectPort,
	shellEscape,
} from "@/src/utils/ssh-utils";
import {
	type SshCommandInput,
	sshCommandMeta,
	sshCommandSchema,
} from "./command";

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
		const parsedPassThrough = splitPassThroughArgs(passThroughArgs);
		let selectedIdentity = parsedPassThrough.identities[0];
		if (parsedPassThrough.blockedOption) {
			logger.error(
				`${parsedPassThrough.blockedOption} is not allowed as it would break the TLS gateway connection.`,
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
					if (parsedPassThrough.requiredValueError) {
						throw new Error(parsedPassThrough.requiredValueError);
					}
					if (parsedPassThrough.identities.length > 1) {
						throw new Error(
							"Certificate mode supports one SSH identity per connection.",
						);
					}
					selectedIdentity ??= findDefaultSshKey();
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

		selectedIdentity ??= findDefaultSshKey();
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
		const { options: ptOptions, command: ptCommand } = parsedPassThrough;

		const finalArgs: string[] = [];
		if (input.verbose) {
			finalArgs.push("-v");
		}
		finalArgs.push(...sshOptions);
		if (certificateFile) {
			if (parsedPassThrough.identities.length === 0 && selectedIdentity) {
				finalArgs.push("-i", resolveSshIdentityPath(selectedIdentity));
			}
			finalArgs.push(
				"-o",
				sshCertificateFileOption(certificateFile),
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

/** Parse pass-through once for SSH options, remote command, and identity selection. */
export function splitPassThroughArgs(args: string[]): {
	options: string[];
	command: string[];
	identities: string[];
	requiredValueError?: string;
	blockedOption?: string;
} {
	const options: string[] = [];
	const command: string[] = [];
	const identities: string[] = [];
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
	let requiredValueError: string | undefined;
	let blockedOption: string | undefined;
	const recordMissingValue = (option: string): void => {
		requiredValueError ??=
			option === "-i"
				? "SSH option -i requires a private-key path."
				: `SSH option ${option} requires a value.`;
	};

	const recordIdentityOption = (value: string): void => {
		const identity = parseIdentityFileOption(value);
		if (identity === "") {
			requiredValueError ??=
				"SSH option IdentityFile requires a private-key path.";
		} else if (identity !== undefined) {
			identities.push(identity);
		}
	};

	let index = 0;
	while (index < args.length) {
		const argument = args[index];
		if (!argument.startsWith("-") || argument === "-") {
			command.push(...args.slice(index));
			break;
		}
		options.push(argument);
		let consumedNextArgument = false;
		for (let optionIndex = 1; optionIndex < argument.length; optionIndex += 1) {
			const option = `-${argument[optionIndex]}`;
			if (!optionsWithArg.has(option)) continue;

			const attachedValue = argument.slice(optionIndex + 1);
			const value = attachedValue || args[index + 1];
			if (!attachedValue && value !== undefined) {
				options.push(value);
				consumedNextArgument = true;
			}
			if (value === undefined || !value || value.startsWith("-")) {
				recordMissingValue(option);
			} else if (option === "-i") {
				identities.push(value);
			} else if (option === "-o") {
				if (value.toLowerCase().startsWith("proxycommand")) {
					blockedOption ??= "-o ProxyCommand";
				}
				recordIdentityOption(value);
			}
			// OpenSSH treats the remainder of a short-flag cluster as the
			// consuming option's value; no later characters are flags.
			break;
		}
		if (consumedNextArgument) index += 1;
		index += 1;
	}
	return { options, command, identities, requiredValueError, blockedOption };
}

function parseIdentityFileOption(value: string): string | undefined {
	const trimmedValue = value.trim();
	const assignment = /^([^=\s]+)\s*=\s*(.*)$/s.exec(trimmedValue);
	const whitespaceValue = /^([^=\s]+)\s+(.*)$/s.exec(trimmedValue);
	const match = assignment ?? whitespaceValue;
	const name = (match?.[1] ?? trimmedValue).trim();
	if (name.toLowerCase() !== "identityfile") return undefined;
	const identityValue = match?.[2]?.trim() ?? "";
	return unquoteSshOptionValue(identityValue);
}

function unquoteSshOptionValue(value: string): string {
	let result = "";
	let quote: "'" | '"' | undefined;
	for (let index = 0; index < value.length; index += 1) {
		const character = value[index];
		if (character === "\\" && index + 1 < value.length) {
			const next = value[index + 1];
			if (/\s/.test(next) || next === "\\" || next === '"' || next === "'") {
				result += next;
				index += 1;
			} else {
				result += character;
			}
			continue;
		}
		if (quote) {
			if (character === quote) quote = undefined;
			else result += character;
			continue;
		}
		if (character === '"' || character === "'") quote = character;
		else result += character;
	}
	return result;
}

export const sshCommand = defineCommand({
	path: ["ssh"],
	meta: sshCommandMeta,
	schema: sshCommandSchema,
	handler: runSshCommand,
});

export default sshCommand;
