import { encryptEnvVars, safeGetCvmInfo } from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClient } from "@/src/lib/client";
import { resolveEnvInputs } from "../resolve-envs";
import {
	getEncryptPubkey,
	verifyAndExtractEnvEncryptPubkey,
} from "../get-encrypt-pubkey";
import {
	envsEncryptCommandMeta,
	envsEncryptCommandSchema,
	type EnvsEncryptCommandInput,
} from "./command";

async function runEnvsEncryptCommand(
	input: EnvsEncryptCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		const envs = resolveEnvInputs(input.env);

		if (envs.length === 0) {
			context.fail("No environment variables found in the provided inputs.");
			return 1;
		}

		let pubkey: string;
		if (input.pubkey !== undefined) {
			// Offline mode: no login, no network, no CVM lookup. For on-chain KMS
			// the caller also supplies the signature, app ID and KMS key; the schema
			// enforces the three flags as an all-or-nothing set of non-empty values
			// and verifies the key before anything is encrypted.
			pubkey =
				input.signature !== undefined ||
				input.appId !== undefined ||
				input.kmsPubkey !== undefined
					? verifyAndExtractEnvEncryptPubkey(
							{ public_key: input.pubkey, signature: input.signature ?? "" },
							input.appId ?? "",
							input.kmsPubkey,
						)
					: input.pubkey;
		} else {
			if (!context.cvmId) {
				context.fail(
					"No CVM ID provided. Pass a CVM identifier, set it in phala.toml, or encrypt offline with --pubkey.",
				);
				return 1;
			}

			const client = await getClient(context);
			const result = await safeGetCvmInfo(client, context.cvmId);

			if (!result.success) {
				context.failWithError(result.error.cause ?? result.error, {
					operation: "Encrypt envs",
					debug: Boolean((input as { debug?: boolean }).debug),
				});
				return 1;
			}

			pubkey = await getEncryptPubkey(client, result.data);
		}

		const encrypted = await encryptEnvVars(envs, pubkey);

		if (input.json) {
			context.success({ encrypted_env: encrypted });
			return 0;
		}

		// Output raw hex only — no colors, no formatting, suitable for piping
		process.stdout.write(input.noNewline ? encrypted : `${encrypted}\n`);

		return 0;
	} catch (error) {
		context.fail(error instanceof Error ? error.message : String(error));
		return 1;
	}
}

export const envsEncryptCommand = defineCommand({
	path: ["envs", "encrypt"],
	meta: envsEncryptCommandMeta,
	schema: envsEncryptCommandSchema,
	handler: runEnvsEncryptCommand,
});

export default envsEncryptCommand;
