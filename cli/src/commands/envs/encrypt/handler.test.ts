/**
 * Tests for envs encrypt command schema and validation
 */

import { describe, test, expect } from "bun:test";
import {
	envsEncryptCommandMeta,
	envsEncryptCommandSchema,
} from "./command";

describe("envsEncryptCommandSchema", () => {
	test("validates with env inputs", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["NODE_ENV=production"],
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.env).toEqual(["NODE_ENV=production"]);
			expect(result.data.interactive).toBe(false);
		}
	});

	test("validates with multiple env inputs", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: [".env", "SECRET=abc", "API_KEY=xyz"],
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.env).toHaveLength(3);
		}
	});

	test("rejects empty env array", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: [],
		});

		expect(result.success).toBe(false);
	});

	test("rejects missing env", () => {
		const result = envsEncryptCommandSchema.safeParse({});

		expect(result.success).toBe(false);
	});

	test("accepts optional cvmId", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			cvmId: "app_abc123",
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.cvmId).toBe("app_abc123");
		}
	});

	test("defaults interactive to false", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.interactive).toBe(false);
		}
	});

	test("defaults noNewline to false", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.noNewline).toBe(false);
		}
	});

	test("accepts noNewline flag", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			noNewline: true,
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.noNewline).toBe(true);
		}
	});

	test("accepts an offline public key", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			pubkey: "ab".repeat(32),
		});

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.pubkey).toBe("ab".repeat(32));
			expect(result.data.signature).toBeUndefined();
		}
	});

	test("accepts a full on-chain KMS verification set", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			pubkey: "ab".repeat(32),
			signature: "cd".repeat(65),
			appId: "0x" + "a1".repeat(20),
			kmsPubkey: "03" + "ef".repeat(32),
		});

		expect(result.success).toBe(true);
	});

	test("accepts 0x-prefixed and mixed-case hex", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			pubkey: `0x${"AB".repeat(32)}`,
			signature: `0x${"CD".repeat(65)}`,
			appId: "app-1",
			kmsPubkey: "03" + "EF".repeat(32),
		});

		expect(result.success).toBe(true);
	});

	test("rejects a KMS signature without --pubkey", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			signature: "cd".repeat(65),
			appId: "0x" + "a1".repeat(20),
			kmsPubkey: "03" + "ef".repeat(32),
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues.map((issue) => issue.path[0])).toContain(
				"pubkey",
			);
		}
	});

	test.each([
		["signature only", { signature: "cd".repeat(65) }],
		["signature and app ID", { signature: "cd".repeat(65), appId: "app-1" }],
		[
			"signature and KMS key",
			{ signature: "cd".repeat(65), kmsPubkey: "03" + "ef".repeat(32) },
		],
	])("rejects a partial verification set (%s)", (_name, flags) => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			pubkey: "ab".repeat(32),
			...flags,
		});

		expect(result.success).toBe(false);
	});

	test.each([
		["pubkey", { pubkey: "not-hex" }],
		["pubkey with odd length", { pubkey: "abc" }],
		["signature", { signature: "zz".repeat(65) }],
		["kmsPubkey", { kmsPubkey: "03" + "ef".repeat(31) + "e" }],
	])("rejects invalid hex for %s", (_name, flags) => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			...flags,
		});

		expect(result.success).toBe(false);
	});

	test("rejects combining --pubkey with --interactive", () => {
		const result = envsEncryptCommandSchema.safeParse({
			env: ["A=1"],
			pubkey: "ab".repeat(32),
			interactive: true,
		});

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues.map((issue) => issue.message)).toContain(
				"cannot combine --pubkey with --interactive",
			);
		}
	});

	test.each([
		["empty app-id", { appId: "" }],
		["empty signature", { signature: "" }],
		["empty kms-pubkey", { kmsPubkey: "" }],
	])(
		"rejects an empty verification flag (%s) instead of skipping verification",
		(_name, flags) => {
			const result = envsEncryptCommandSchema.safeParse({
				env: ["A=1"],
				pubkey: "ab".repeat(32),
				...flags,
			});

			expect(result.success).toBe(false);
			if (!result.success) {
				expect(
					result.error.issues.map((issue) => issue.message).join("\n"),
				).toContain("must be non-empty when verifying a KMS signature");
			}
		},
	);
});

describe("envsEncryptCommandMeta examples", () => {
	test("offline examples use env placeholders, not ellipsis values", () => {
		const examples = envsEncryptCommandMeta.examples ?? [];
		const offline = examples.filter((example) =>
			example.value.includes("--pubkey"),
		);
		expect(offline.length).toBeGreaterThan(0);
		for (const example of offline) {
			expect(example.value).not.toContain("...");
			expect(example.value).toContain("$ENV_PUBKEY");
		}
	});
});
