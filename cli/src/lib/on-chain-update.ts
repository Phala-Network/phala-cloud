import type { Client, CvmFinalityWait, PatchCvmResult } from "@phala/cloud";
import {
	SUPPORTED_CHAINS,
	safeAddComposeHash,
	safeAddDevice,
	safeCheckOnChainPrerequisites,
} from "@phala/cloud";
import {
	assertNoConflictingSigningFlags,
	executeAppActionViaCloudAa,
} from "@/src/lib/cloud-aa";
import {
	type EpochsWritten,
	formatEpochsWritten,
	readEpochsWritten,
} from "@/src/lib/app-epoch";
import { logger } from "@/src/utils/logger";

type UpdateAcceptance = {
	correlationId: string;
	status?: string;
	finalityWait?: CvmFinalityWait | null;
	portPolicyUnlistedPorts?: number[];
};

export type OnChainPhase2 = (
	composeHash: string,
	transactionHash: string,
) => Promise<UpdateAcceptance>;

export type OnChainUpdateOptions = {
	prepareOnly: boolean;
	privateKey?: string;
	useCloudAa?: boolean;
	maxGasUsd?: number;
	// biome-ignore lint/suspicious/noExplicitAny: Client generic parameter varies by caller
	client?: Client<any>;
	stderr?: NodeJS.WriteStream;
	rpcUrl?: string;
	composeHash?: string;
	transactionHash?: string;
	json?: boolean;
	debug?: boolean;
};

export type OnChainUpdateOutcome =
	| { prepared: true }
	| ({
			prepared: false;
			chainId?: number;
			transactionHash?: string;
			composeHash?: string;
	  } & UpdateAcceptance);

/**
 * Run a compose-hash-affecting CVM update through on-chain KMS two-phase flow.
 *
 * `phase1` is skipped when both composeHash and transactionHash are already set.
 * `--prepare-only` prints the hash and follow-up command, then stops.
 */
export async function runTwoPhaseComposeUpdate(args: {
	phase1: () => Promise<PatchCvmResult>;
	phase2: OnChainPhase2;
	options: OnChainUpdateOptions;
	appId?: string;
	followUpLines: (composeHashHex: string, commitToken?: string) => string[];
	stdout: NodeJS.WriteStream;
}): Promise<OnChainUpdateOutcome> {
	const { options, followUpLines, stdout } = args;

	if (options.composeHash && options.transactionHash) {
		const confirmed = await args.phase2(
			options.composeHash,
			options.transactionHash,
		);
		return {
			...confirmed,
			prepared: false,
			composeHash: options.composeHash,
			transactionHash: options.transactionHash,
		};
	}

	const result = await args.phase1();
	if (!result.requiresOnChainHash) {
		return "correlationId" in result
			? { ...result, prepared: false }
			: { prepared: false, correlationId: "" };
	}

	const appId = args.appId || result.appId;

	if (options.prepareOnly) {
		printPreparedUpdate({
			result,
			appId,
			json: options.json !== false,
			followUpLines,
			stdout,
		});
		return { prepared: true };
	}

	assertNoConflictingSigningFlags({
		useCloudAa: options.useCloudAa,
		privateKey: options.privateKey,
	});
	if (!options.privateKey && !options.useCloudAa) {
		throw new Error(
			"Private key is required for contract DstackApp (or pass --use-cloud-aa)",
		);
	}

	if (options.debug) {
		console.log("[DEBUG] patchCvm.composeHash:", result.composeHash);
		console.log("[DEBUG] cvm.app_id:", appId);
		console.log("[DEBUG] patchCvm.deviceId:", result.deviceId);
	}

	const cvmChainId = result.kmsInfo?.chain_id;
	const cvmChain =
		cvmChainId != null ? SUPPORTED_CHAINS[cvmChainId] : undefined;
	if (!cvmChain) {
		throw new Error(
			cvmChainId != null
				? `CVM chain id ${cvmChainId} is not supported by this CLI build`
				: "CVM kms_info is missing chain_id",
		);
	}

	const prereqs = await safeCheckOnChainPrerequisites({
		chain: cvmChain,
		rpcUrl: options.rpcUrl,
		appAddress: appId as `0x${string}`,
		deviceId: result.deviceId,
		composeHash: result.composeHash,
	});

	if (!prereqs.success) {
		throw new Error(
			`Failed to check on-chain prerequisites (contract: ${appId}): ${errorMessage(prereqs)}`,
		);
	}

	if (options.debug) {
		console.log("[DEBUG] prereqs:", prereqs.data);
	}

	let transactionHash: string;
	if (options.useCloudAa) {
		if (!options.client) {
			throw new Error("API client is required when --use-cloud-aa is enabled");
		}
		if (!prereqs.data.deviceAllowed) {
			logger.info("Device not registered on-chain, adding via Cloud AA...");
			await executeAppActionViaCloudAa(options.client, {
				appId,
				spec: { action: "add_device", device_id: result.deviceId },
				maxGasUsd: options.maxGasUsd,
				stderr: options.stderr,
			});
		}
		const actionOutcome = await executeAppActionViaCloudAa(options.client, {
			appId,
			spec: { action: "add_compose_hash", compose_hash: result.composeHash },
			maxGasUsd: options.maxGasUsd,
			stderr: options.stderr,
		});
		transactionHash = actionOutcome.transactionHash;
	} else {
		if (!prereqs.data.deviceAllowed) {
			logger.info("Device not registered on-chain, adding...");
			const deviceResult = await safeAddDevice({
				chain: cvmChain,
				rpcUrl: options.rpcUrl,
				appAddress: appId as `0x${string}`,
				deviceId: result.deviceId,
				privateKey: options.privateKey as `0x${string}`,
			});
			if (!deviceResult.success) {
				throw new Error(
					`Failed to register device on-chain (device: ${result.deviceId}): ${errorMessage(deviceResult)}`,
				);
			}
			logEpochRange(
				"device allowlist",
				readEpochsWritten(
					(deviceResult.data as { epochsWritten?: unknown }).epochsWritten,
				),
				options.debug,
			);
		}

		const receipt_result = await safeAddComposeHash({
			chain: cvmChain,
			rpcUrl: options.rpcUrl,
			appId: appId as `0x${string}`,
			composeHash: result.composeHash,
			privateKey: options.privateKey as `0x${string}`,
		});
		if (!receipt_result.success) {
			throw new Error(
				`Failed to register compose hash on-chain (hash: ${result.composeHash}): ${errorMessage(receipt_result)}`,
			);
		}

		transactionHash = (receipt_result.data as { transactionHash: string })
			.transactionHash;
		logEpochRange(
			"compose hash allowlist",
			readEpochsWritten(
				(receipt_result.data as { epochsWritten?: unknown }).epochsWritten,
			),
			options.debug,
		);
	}
	if (options.debug) {
		console.log("[DEBUG] transactionHash:", transactionHash);
	}

	const confirmed = await args.phase2(result.composeHash, transactionHash);
	return {
		...confirmed,
		prepared: false,
		chainId: cvmChain.id,
		transactionHash,
		composeHash: result.composeHash,
	};
}

/**
 * Epoch-aware app contracts store allowlist rows per epoch. The SDK reports the
 * range it wrote; surface it on the debug channel so a `--debug` deploy shows
 * which epochs the compose hash covers.
 */
function logEpochRange(
	label: string,
	epochs: EpochsWritten | undefined,
	debug: boolean | undefined,
): void {
	if (!epochs) return;
	logger.debug(`${label} written for ${formatEpochsWritten(epochs)}`);
	if (debug) {
		console.log(`[DEBUG] ${label} epochs: ${epochs[0]}..${epochs[1]}`);
	}
}

function errorMessage(result: unknown): string {
	if (
		result &&
		typeof result === "object" &&
		"error" in result &&
		result.error &&
		typeof result.error === "object" &&
		"message" in result.error &&
		typeof result.error.message === "string"
	) {
		return result.error.message;
	}
	return "unknown error";
}

function printPreparedUpdate(args: {
	result: Extract<PatchCvmResult, { requiresOnChainHash: true }>;
	appId: string;
	json: boolean;
	followUpLines: (composeHashHex: string, commitToken?: string) => string[];
	stdout: NodeJS.WriteStream;
}): void {
	const { result, appId, json, followUpLines, stdout } = args;
	const chainId = result.kmsInfo?.chain_id;
	const chain = result.kmsInfo?.chain as
		| { name?: string; blockExplorers?: { default?: { url?: string } } }
		| undefined;
	const explorerUrl = chain?.blockExplorers?.default?.url;
	const contractExplorerUrl =
		explorerUrl && appId
			? `${explorerUrl}/address/${appId.startsWith("0x") ? appId : `0x${appId}`}`
			: undefined;
	const composeHashHex = result.composeHash.startsWith("0x")
		? result.composeHash
		: `0x${result.composeHash}`;
	const onchain = result.onchainStatus;
	const output = {
		success: true,
		prepare_only: true,
		compose_hash: composeHashHex,
		app_id: appId,
		device_id: result.deviceId,
		kms_info: result.kmsInfo,
		chain_id: chainId,
		contract_explorer_url: contractExplorerUrl,
		onchain_status: onchain,
		commit_token: result.commitToken,
		commit_url: result.commitUrl,
		api_commit_url: result.apiCommitUrl,
	};

	if (json) {
		stdout.write(`${JSON.stringify(output, null, 2)}\n`);
		return;
	}

	const lines = [
		"CVM update prepared successfully (pending on-chain approval).",
		"",
		`Compose Hash:    ${composeHashHex}`,
		`App ID:          ${appId}`,
		`Device ID:       ${result.deviceId}`,
	];
	if (chainId) {
		lines.push(`Chain:           ${chain?.name || "Unknown"} (ID: ${chainId})`);
	}
	if (contractExplorerUrl) {
		lines.push(`Contract:        ${contractExplorerUrl}`);
	}
	lines.push(
		`Commit Token:    ${result.commitToken || "N/A"}`,
		`Commit URL:      ${result.commitUrl || "N/A"}`,
		`API Commit URL:  ${result.apiCommitUrl || "N/A"} (POST)`,
	);
	if (onchain) {
		const hashStatus = onchain.compose_hash_allowed
			? "registered"
			: "NOT registered";
		const deviceStatus = onchain.device_id_allowed
			? "registered"
			: "NOT registered";
		lines.push(
			"",
			"On-chain Status:",
			`  Compose Hash:  ${hashStatus}`,
			`  Device ID:     ${deviceStatus}`,
		);
		if (onchain.is_allowed) {
			lines.push(
				"  All prerequisites met. You can commit with --transaction-hash already-registered.",
			);
		}
	}
	lines.push("", "To complete the update after on-chain approval:");
	lines.push(...followUpLines(composeHashHex, result.commitToken));
	stdout.write(`${lines.join("\n")}\n`);
}
