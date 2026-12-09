import type { CliApiClient } from "@/src/lib/client";
import { logger } from "@/src/utils/logger";
import {
	verifyEnvEncryptPublicKeyLegacy,
	waitForAppEnvEncryptPubKey,
	type GetAppEnvEncryptPubKey,
	type GetAppEnvEncryptPubKeyRequest,
} from "@phala/cloud";

function stripHexPrefix(value: string): string {
	return value.startsWith("0x") ? value.slice(2) : value;
}

function normalizeHex(value: string): string {
	return stripHexPrefix(value).toLowerCase();
}

function hexToBytes(value: string, field: string): Uint8Array {
	const hex = stripHexPrefix(value);
	if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
		throw new Error(`Invalid ${field}`);
	}
	return new Uint8Array(Buffer.from(hex, "hex"));
}

function withoutConsoleError<T>(fn: () => T): T {
	const original = console.error;
	console.error = () => {};
	try {
		return fn();
	} finally {
		console.error = original;
	}
}

export function verifyAndExtractEnvEncryptPubkey(
	response: GetAppEnvEncryptPubKey,
	appId: string,
	expectedKmsPubkey?: string | null,
): string {
	if (!expectedKmsPubkey) {
		throw new Error(
			"KMS k256_pubkey is required to verify encryption public key",
		);
	}

	// The SDK logs the raw parse exception with console.error before returning
	// null. The caller reports the failure, so keep that stack trace out of
	// the default output.
	const recoveredKmsPubkey = withoutConsoleError(() =>
		verifyEnvEncryptPublicKeyLegacy(
			hexToBytes(response.public_key, "encryption public key"),
			hexToBytes(response.signature, "encryption public key signature"),
			appId,
		),
	);
	if (!recoveredKmsPubkey) {
		throw new Error("Invalid encryption public key signature");
	}
	if (normalizeHex(recoveredKmsPubkey) !== normalizeHex(expectedKmsPubkey)) {
		throw new Error("Encryption public key signature does not match KMS");
	}

	return response.public_key;
}

export async function getOnchainEnvEncryptPubkey(
	client: CliApiClient,
	request: GetAppEnvEncryptPubKeyRequest,
	expectedKmsPubkey?: string | null,
	options?: { retryLegacyTransientErrors?: boolean },
): Promise<string> {
	const response = await waitForAppEnvEncryptPubKey(client, request, {
		retryLegacyTransientErrors: options?.retryLegacyTransientErrors,
		onFinalityWait(details) {
			const chain = details ? ` on ${details.chain_name}` : "";
			const eta = details?.eta_seconds;
			const estimate =
				eta == null
					? "No finality estimate is available."
					: `Estimated time remaining: ${eta} ${eta === 1 ? "second" : "seconds"}.`;
			logger.info(
				`Waiting for the KMS environment encryption public key: app registration is not yet finalized${chain}. ${estimate}`,
			);
		},
	});

	return verifyAndExtractEnvEncryptPubkey(
		response,
		request.app_id,
		expectedKmsPubkey,
	);
}

/**
 * Resolve the encryption public key for a CVM.
 *
 * Centralized KMS (phala/legacy):
 * - 2026-01-21+: kms_info.encrypted_env_pubkey
 * - 2025-10-28: top-level encrypted_env_pubkey
 *
 * Decentralized KMS (ethereum/base): fetches from KMS endpoint.
 */
export async function getEncryptPubkey(
	client: CliApiClient,
	cvm: {
		app_id?: string | null;
		kms_type?: string | null;
		/** Legacy top-level field from API version 2025-10-28. */
		encrypted_env_pubkey?: string | null;
		kms_info?: {
			chain_id?: number | null;
			encrypted_env_pubkey?: string | null;
			k256_pubkey?: string | null;
			slug?: string | null;
			id?: string | number | null;
		} | null;
	},
): Promise<string> {
	const isDecentralized = (cvm.kms_info?.chain_id ?? 0) > 0;

	if (isDecentralized) {
		const kmsSlug =
			cvm.kms_info?.slug ||
			cvm.kms_type ||
			(typeof cvm.kms_info?.id === "string" ? cvm.kms_info.id : null);
		if (!kmsSlug) {
			throw new Error("KMS type is required for decentralized KMS");
		}
		if (!cvm.app_id) {
			throw new Error("app_id is required for decentralized KMS");
		}

		return getOnchainEnvEncryptPubkey(
			client,
			{ app_id: cvm.app_id, kms: kmsSlug },
			cvm.kms_info?.k256_pubkey,
		);
	}

	// Centralized KMS: nested field first (current schema), then legacy top-level.
	const pubkey =
		cvm.kms_info?.encrypted_env_pubkey ?? cvm.encrypted_env_pubkey ?? null;
	if (!pubkey) {
		throw new Error(
			"CVM does not have an encryption public key. The CVM may not support encrypted environment variables.",
		);
	}
	return pubkey;
}
