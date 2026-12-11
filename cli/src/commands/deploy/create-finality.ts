import {
	type DeployAppAuth,
	GetAppEnvEncryptPubKeySchema,
	PhalaCloudError,
	ResourceError,
} from "@phala/cloud";
import { globalCommandOptions } from "@/src/core/common-flags";
import type { CommandContext } from "@/src/core/types";
import type { CliApiClient } from "@/src/lib/client";
import { isKeyValueFormat } from "@/src/utils/env-parsing";
import {
	formatFinalityEta,
	getChainFinalityEtaSeconds,
	getFinalityTimeoutMs,
} from "@/src/utils/finality";
import { normalizeCliError } from "@/src/utils/logger";
import {
	getRateLimitRetryDelayMs,
	sleepWithinDeadline,
} from "@/src/utils/rate-limit";
import { deployCommandMeta } from "./command";

function shellQuote(value: string): string {
	return /^[a-zA-Z0-9_./:@-]+$/.test(value)
		? value
		: `'${value.replace(/'/g, "'\\''")}'`;
}

function appendArgument(command: string[], flag: string, value: string) {
	// A separate token starting with '-' is parsed as another flag, even if
	// the shell had to unquote it first.
	if (value.startsWith("-")) command.push(`${flag}=${shellQuote(value)}`);
	else command.push(flag, shellQuote(value));
}

function existingContractCommand(
	flags: CommandContext["rawFlags"],
	appId: string,
	kmsContract: string,
	composeFilePath: string | undefined,
) {
	const command = ["phala", "deploy"];
	const secretVariables: string[] = [];
	const secretArg = (name: string) => {
		secretVariables.push(name);
		return `"\${${name}:?}"`;
	};
	const options = new Map(
		[...globalCommandOptions, ...(deployCommandMeta.options ?? [])].map(
			(option) => [option.name, option],
		),
	);
	for (const option of options.values()) {
		if (
			[
				"private-key",
				"rpc-url",
				"custom-app-id",
				"generate-launch-token",
			].includes(option.name)
		)
			continue;
		const flag = `--${option.name}`;
		const value = flags[flag];
		const negated = option.negatedName ? `--${option.negatedName}` : undefined;
		if (negated && flags[negated]) {
			command.push(negated);
		} else if (value === true) {
			command.push(flag);
		} else if (typeof value === "number") {
			appendArgument(command, flag, String(value));
		} else if (typeof value === "string") {
			const secret = {
				"api-token": "PHALA_CLOUD_API_KEY",
				"launch-token": "PHALA_DEPLOY_LAUNCH_TOKEN",
				token: "PHALA_DEPLOY_COMMIT_TOKEN",
			};
			const variable = secret[option.name as keyof typeof secret];
			if (variable) {
				const substitution = secretArg(variable);
				if (value.startsWith("-")) command.push(`${flag}=${substitution}`);
				else command.push(flag, substitution);
			} else {
				appendArgument(command, flag, value);
			}
		} else if (option.name === "env" && Array.isArray(value)) {
			for (const [index, item] of value.entries()) {
				if (typeof item !== "string") continue;
				if (isKeyValueFormat(item)) {
					command.push(flag, secretArg(`PHALA_DEPLOY_ENV_${index + 1}`));
				} else {
					appendArgument(command, flag, item);
				}
			}
		} else if (Array.isArray(value)) {
			for (const item of value) {
				if (typeof item === "string") appendArgument(command, flag, item);
			}
		}
	}
	if (composeFilePath && !flags["--compose"]) {
		appendArgument(command, "--compose", composeFilePath);
	}
	if (!flags["--kms-contract"] && !flags["--kms-contract-id"]) {
		appendArgument(command, "--kms-contract", kmsContract);
	}
	appendArgument(command, "--custom-app-id", appId);
	return [
		...(secretVariables.length
			? [
					`Set ${secretVariables.join(", ")} to the original values before resuming. For inline environment variables, use the full NAME=VALUE argument.`,
				]
			: []),
		"No new signature is needed for the original compose hash.",
		`Resume from the same directory with the existing app contract:\n${command.join(" ")}`,
	].join("\n");
}

function isRetryablePubkeyError(error: unknown): error is PhalaCloudError {
	if (!(error instanceof PhalaCloudError)) return false;
	if (error instanceof ResourceError) {
		// The server waits for the registration block to finalize (409), or
		// says the app is not registered on this KMS's chain (404).
		if (error.errorCode === "ERR-12-008") return true;
		if (error.errorCode === "ERR-12-009") return false;
	}
	if ([0, 408, 429, 502, 503, 504].includes(error.status)) return true;
	// Some API versions can distinguish a not-yet-registered app from an outage.
	// Do not retry invalid IDs, KMS mismatches, or use-of-sealed-key errors.
	return (
		(error.status === 400 || error.status === 404) &&
		/\b(?:AppNotRegistered|app(?:lication)? (?:is )?not (?:yet )?registered)\b/i.test(
			error.message,
		)
	);
}

function readApiMessage(data: unknown): string | undefined {
	if (!data || typeof data !== "object") return;
	if (
		"message" in data &&
		typeof data.message === "string" &&
		data.message.trim()
	)
		return data.message;
	if ("detail" in data) {
		if (typeof data.detail === "string" && data.detail.trim())
			return data.detail;
		if (
			data.detail &&
			typeof data.detail === "object" &&
			"message" in data.detail &&
			typeof data.detail.message === "string" &&
			data.detail.message.trim()
		) {
			return data.detail.message;
		}
	}
}

function errorMessage(error: unknown): string {
	if (error instanceof PhalaCloudError) {
		return readApiMessage(error.data) ?? error.message;
	}
	if (
		error &&
		typeof error === "object" &&
		"message" in error &&
		typeof error.message === "string"
	) {
		return error.message;
	}
	return String(error);
}

function addCreateErrorContext(
	error: unknown,
	lines: readonly string[],
): Error {
	const message = [errorMessage(error), ...lines].join("\n");
	if (!(error instanceof PhalaCloudError)) return new Error(message);
	// The CLI renderer prefers the API body or cause over Error.message. Keep
	// the semantic code without either, so the recovery text reaches stdout in
	// JSON mode and raw response fields do not expose credentials.
	const { errorCode, requestId } = normalizeCliError(error);
	return new PhalaCloudError(message, {
		status: error.status,
		statusText: error.statusText,
		requestId,
		code: errorCode,
	});
}

export function isDefinitiveCreateRejection(error: unknown): boolean {
	// A lost response, server error, or unreadable success response cannot
	// tell us whether the POST took effect. A conflict may mean the commit
	// is already being processed.
	return (
		error instanceof PhalaCloudError &&
		error.status >= 400 &&
		error.status < 500 &&
		![408, 409, 425].includes(error.status)
	);
}

function resolveKmsFinalityEtaSeconds(kms: {
	chainId: number;
	finalityEtaSeconds?: number | null;
	blockTag?: string | null;
}): number | null {
	if (kms.finalityEtaSeconds !== undefined && kms.finalityEtaSeconds !== null) {
		return kms.finalityEtaSeconds;
	}
	return kms.blockTag === "latest"
		? 0
		: getChainFinalityEtaSeconds(
				kms.chainId,
				kms.blockTag === "safe" ? "safe" : "finalized",
			);
}

export function createRecoveryError(
	error: unknown,
	registration: DeployAppAuth,
	kms: {
		chainId: number;
		address: string;
		finalityEtaSeconds?: number | null;
		blockTag?: string | null;
	},
	resume: { flags: CommandContext["rawFlags"]; composeFilePath?: string },
	submission: "not_submitted" | "unknown",
): Error {
	const { appId } = registration;
	const { flags, composeFilePath } = resume;
	const eta = resolveKmsFinalityEtaSeconds(kms);
	const generatedToken =
		flags["--generate-launch-token"] && !flags["--launch-token"];
	return addCreateErrorContext(error, [
		submission === "not_submitted"
			? "The CVM was not submitted."
			: "Phala Cloud may have accepted the CVM create request. Check the CVM list (`phala cvms list`) and the operations of any matching CVM before retrying. Do not rerun if the request was accepted.",
		`App ID: ${appId}`,
		...registrationProof(registration),
		...(generatedToken
			? [
					"The registered compose hash is tied to a generated launch token. To reuse that hash, you need the original token. If you have it, pass it privately with --launch-token and use the original compose settings with --custom-app-id.",
					"If you cannot recover the original token, prepare a deployment with a replacement token and register the new compose hash on the existing app contract. Then deploy with the same replacement token and --custom-app-id.",
				]
			: [
					existingContractCommand(flags, appId, kms.address, composeFilePath),
					...(eta == null || eta <= 0
						? []
						: [
								`If the key is still unavailable, wait about ${Math.ceil(eta / 60)} min and rerun.`,
							]),
				]),
	]);
}

export function createGpuRentalPaymentRecoveryError(
	error: unknown,
	registration: DeployAppAuth,
): Error {
	return addCreateErrorContext(error, registrationProof(registration));
}

function registrationProof(registration: DeployAppAuth): string[] {
	return [
		`App contract: ${registration.appAuthAddress}`,
		`Registration transaction hash: ${registration.transactionHash}`,
	];
}

/** A fresh registration is the only case in which a key read waits for finality. */
export async function getNewContractEnvPubkey(
	client: CliApiClient,
	registration: DeployAppAuth,
	kms: {
		reference: string;
		chainId: number;
		finalityEtaSeconds?: number | null;
		blockTag?: string | null;
	},
	onProgress: (message: string) => void,
) {
	const { appId, transactionHash } = registration;
	const eta = resolveKmsFinalityEtaSeconds(kms);
	const timeoutMs = getFinalityTimeoutMs(eta);
	const startedAt = Date.now();
	const deadline = startedAt + timeoutMs;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let lastError: PhalaCloudError | undefined;
	let nextProgressAt = startedAt;
	let rateLimitAttempt = 0;

	const endpoint = `/kms/${encodeURIComponent(kms.reference)}/pubkey/${encodeURIComponent(appId)}`;
	const poll = async () => {
		while (!controller.signal.aborted && Date.now() < deadline) {
			try {
				const response = await client.get(endpoint, {
					signal: controller.signal,
					retry: 0,
					ignoreResponseError: false,
				});
				if (Date.now() >= deadline) return;
				return GetAppEnvEncryptPubKeySchema.parse(response);
			} catch (error) {
				if (controller.signal.aborted) return;
				if (!isRetryablePubkeyError(error)) throw error;
				lastError = error;
				const now = Date.now();
				if (now >= nextProgressAt && now < deadline) {
					onProgress(
						`Transaction ${transactionHash} was included. Waiting for the KMS environment encryption public key for app ${appId}. ${formatFinalityEta(eta)} The CVM has not been submitted.`,
					);
					nextProgressAt = now + 60_000;
				}
				const rateLimitDelay = getRateLimitRetryDelayMs(
					error,
					rateLimitAttempt,
				);
				rateLimitAttempt =
					rateLimitDelay === undefined ? 0 : rateLimitAttempt + 1;
				await sleepWithinDeadline(
					Math.max(15_000, rateLimitDelay ?? 0),
					deadline,
				);
			}
		}
	};

	try {
		const expired = new Promise<undefined>((resolve) => {
			controller.signal.addEventListener("abort", () => resolve(undefined), {
				once: true,
			});
		});
		const key = await Promise.race([poll(), expired]);
		if (key) return key;
		const message =
			"Stopped waiting for the KMS environment encryption public key.";
		throw lastError
			? addCreateErrorContext(lastError, [message])
			: new Error(message);
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}
