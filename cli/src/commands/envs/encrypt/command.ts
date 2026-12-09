import { z } from "zod";
import type { CommandMeta } from "@/src/core/types";
import {
	cvmIdArgument,
	interactiveOption,
	jsonOption,
} from "@/src/core/common-flags";

export const envsEncryptCommandMeta: CommandMeta = {
	name: "encrypt",
	description:
		"Encrypt environment variables for a CVM (sealed, only readable inside TEE)",
	stability: "stable",
	offlineWhenOption: "pubkey",
	arguments: [cvmIdArgument],
	options: [
		jsonOption,
		interactiveOption,
		{
			name: "env",
			shorthand: "e",
			description:
				"Environment variable (KEY=VALUE) or env file path (repeatable)",
			type: "string[]",
			target: "env",
			group: "basic",
		},
		{
			name: "no-newline",
			shorthand: "n",
			description: "Do not print trailing newline (useful for piping)",
			type: "boolean",
			target: "noNewline",
			group: "basic",
		},
		{
			name: "pubkey",
			argumentName: "hex",
			description:
				"Encrypt offline with this env encryption public key (hex). No login, network, or CVM lookup; a CVM ID is not required",
			type: "string",
			target: "pubkey",
			group: "basic",
		},
		{
			name: "signature",
			argumentName: "hex",
			description:
				"KMS signature over the public key (hex); the key is verified before encrypting. Requires --pubkey, --app-id and --kms-pubkey",
			type: "string",
			target: "signature",
			group: "advanced",
		},
		{
			name: "app-id",
			argumentName: "id",
			description:
				"App ID the KMS signature is bound to. Requires --signature, --pubkey and --kms-pubkey",
			type: "string",
			target: "appId",
			group: "advanced",
		},
		{
			name: "kms-pubkey",
			argumentName: "hex",
			description:
				"Expected KMS k256 public key (hex); the signature must recover to this key. Requires --signature, --pubkey and --app-id",
			type: "string",
			target: "kmsPubkey",
			group: "advanced",
		},
	],
	examples: [
		{
			name: "Encrypt inline variables",
			value: "phala envs encrypt app_abc123 -e SECRET=value -e API_KEY=xxx",
		},
		{
			name: "Encrypt from env file",
			value: "phala envs encrypt app_abc123 -e .env",
		},
		{
			name: "Encrypt with CVM from phala.toml",
			value: "phala envs encrypt -e .env.production",
		},
		{
			name: "Get the ciphertext as JSON",
			value: "phala envs encrypt app_abc123 -e .env --json",
		},
		{
			name: "Pipe to file for later use",
			value: "phala envs encrypt app_abc123 -e .env > encrypted.hex",
		},
		{
			name: "Pipe without trailing newline",
			value: "phala envs encrypt app_abc123 -n -e .env | some-tool",
		},
		{
			name: "Encrypt offline with a known public key (no login or network)",
			value: 'phala envs encrypt --pubkey "$ENV_PUBKEY" -e SECRET=value',
		},
		{
			name: "Verify an on-chain KMS key, then encrypt offline",
			value:
				'phala envs encrypt --pubkey "$ENV_PUBKEY" --signature "$KMS_SIGNATURE" --app-id "$APP_ID" --kms-pubkey "$KMS_PUBKEY" -e .env',
		},
	],
};

const hexBytesRegex = /^(0x)?(?:[0-9a-fA-F]{2})+$/;

export const envsEncryptCommandSchema = z
	.object({
		cvmId: z.string().optional(),
		env: z.array(z.string()).min(1, "At least one -e argument is required"),
		json: z.boolean().default(false),
		noNewline: z.boolean().default(false),
		interactive: z.boolean().default(false),
		pubkey: z.string().optional(),
		signature: z.string().optional(),
		appId: z.string().optional(),
		kmsPubkey: z.string().optional(),
	})
	.superRefine((value, ctx) => {
		if (value.pubkey !== undefined && value.interactive) {
			ctx.addIssue({
				code: "custom",
				path: ["interactive"],
				message: "cannot combine --pubkey with --interactive",
			});
		}
		const verifyFlags = [
			["signature", "--signature"],
			["appId", "--app-id"],
			["kmsPubkey", "--kms-pubkey"],
		] as const;
		// Presence means the flag was passed, even with an empty value: an empty
		// --app-id must not silently skip verification.
		const present = verifyFlags.filter(([field]) => value[field] !== undefined);
		if (present.length > 0) {
			if (value.pubkey === undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["pubkey"],
					message:
						"--pubkey is required when verifying a KMS signature (--signature, --app-id, --kms-pubkey)",
				});
			}
			for (const [field, flag] of verifyFlags) {
				if (!value[field]) {
					ctx.addIssue({
						code: "custom",
						path: [field],
						message: `${flag} must be non-empty when verifying a KMS signature`,
					});
				}
			}
		}
		for (const [field, flag] of [
			["pubkey", "--pubkey"],
			["signature", "--signature"],
			["kmsPubkey", "--kms-pubkey"],
		] as const) {
			const fieldValue = value[field];
			if (fieldValue !== undefined && !hexBytesRegex.test(fieldValue)) {
				ctx.addIssue({
					code: "custom",
					path: [field],
					message: `${flag} must be hex bytes`,
				});
			}
		}
	});

export type EnvsEncryptCommandInput = z.infer<typeof envsEncryptCommandSchema>;
