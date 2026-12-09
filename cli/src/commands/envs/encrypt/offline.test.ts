/**
 * Tests for offline `phala envs encrypt --pubkey` mode.
 *
 * Offline mode must not log in, call the API, or resolve a CVM: the KMS
 * client is mocked to fail the test if anything touches the network path.
 */

import {
	afterAll,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test,
} from "bun:test";
import type { CommandContext } from "@/src/core/types";

const realClient = await import(
	`${require.resolve("@/src/lib/client")}?envs-encrypt-offline-real`
);

// Fixture from get-encrypt-pubkey.test.ts: a legacy KMS signature over the
// public key, bound to the app ID and recoverable to the KMS k256 key.
const appId = `0x${"a1".repeat(20)}`;
const publicKey = "ab".repeat(32);
const signature =
	"ae3616e3db118c34ea8d787b1b42115a4da47caa6f08a0c6260a75da24610f5c3b8f9ec72dbb0c26c566f5d076c5ab2224b6566c6c2afb7e946203df480c329f00";
const kmsPublicKey =
	"031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f";

const getClient = mock(() =>
	Promise.reject(new Error("getClient must not be called in offline mode")),
);
mock.module("@/src/lib/client", () => ({ ...realClient, getClient }));

const { envsEncryptCommand } = await import("./index");

function makeContext(
	capture: { failures: string[] },
	cvmId?: string,
): CommandContext {
	return {
		argv: [],
		rawFlags: {},
		rawPositionals: [],
		cwd: process.cwd(),
		env: process.env,
		stdout: process.stdout,
		stderr: process.stderr,
		stdin: process.stdin,
		projectConfig: {},
		globalOptions: { json: true },
		cvmId,
		success() {},
		fail(message: string) {
			capture.failures.push(message);
		},
		failWithError() {},
	} as unknown as CommandContext;
}

function captureStdout() {
	const writes: string[] = [];
	const spy = spyOn(process.stdout, "write").mockImplementation(
		(chunk: unknown) => {
			writes.push(String(chunk));
			return true;
		},
	);
	return {
		writes,
		text: () => writes.join(""),
		[Symbol.dispose]: () => spy.mockRestore(),
	};
}

afterAll(() => {
	mock.module("@/src/lib/client", () => ({ ...realClient }));
});

beforeEach(() => {
	getClient.mockClear();
});

describe("envs encrypt --pubkey (offline)", () => {
	test("encrypts with a public key and no CVM ID, login, or network", async () => {
		const failures: string[] = [];
		using stdout = captureStdout();

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: publicKey,
				noNewline: false,
				interactive: false,
				json: false,
			},
			makeContext({ failures }),
		);

		expect(code).toBe(0);
		expect(failures).toEqual([]);
		expect(getClient).not.toHaveBeenCalled();
		expect(stdout.text()).toMatch(/^[0-9a-f]+\n$/);
	});

	test("omits the trailing newline with --no-newline", async () => {
		using stdout = captureStdout();

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: publicKey,
				noNewline: true,
				interactive: false,
				json: false,
			},
			makeContext({ failures: [] }),
		);

		expect(code).toBe(0);
		expect(stdout.text()).toMatch(/^[0-9a-f]+$/);
	});

	test("verifies an on-chain KMS signature before encrypting", async () => {
		const failures: string[] = [];
		using stdout = captureStdout();

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: publicKey,
				signature,
				appId,
				kmsPubkey: kmsPublicKey,
				noNewline: false,
				interactive: false,
				json: false,
			},
			makeContext({ failures }),
		);

		expect(code).toBe(0);
		expect(failures).toEqual([]);
		expect(getClient).not.toHaveBeenCalled();
		expect(stdout.text()).toMatch(/^[0-9a-f]+\n$/);
	});

	test("accepts 0x-prefixed and mixed-case hex inputs", async () => {
		const failures: string[] = [];
		using stdout = captureStdout();

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: `0x${publicKey.toUpperCase()}`,
				signature: `0x${signature.toUpperCase()}`,
				appId,
				kmsPubkey: `0x${kmsPublicKey.toUpperCase()}`,
				noNewline: false,
				interactive: false,
				json: false,
			},
			makeContext({ failures }),
		);

		expect(code).toBe(0);
		expect(failures).toEqual([]);
		expect(stdout.text()).toMatch(/^[0-9a-f]+\n$/);
	});

	test("refuses to encrypt when the signer does not match the KMS key", async () => {
		const failures: string[] = [];
		using stdout = captureStdout();

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: publicKey,
				signature,
				appId,
				kmsPubkey: "cc".repeat(33),
				noNewline: false,
				interactive: false,
				json: false,
			},
			makeContext({ failures }),
		);

		expect(code).toBe(1);
		expect(failures.join("\n")).toContain("does not match KMS");
		expect(stdout.text()).toBe("");
	});

	test("refuses to encrypt when the signature is invalid", async () => {
		const failures: string[] = [];
		using stdout = captureStdout();

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: publicKey,
				signature: "ff".repeat(65),
				appId,
				kmsPubkey: kmsPublicKey,
				noNewline: false,
				interactive: false,
				json: false,
			},
			makeContext({ failures }),
		);

		expect(code).toBe(1);
		expect(failures.join("\n")).toContain(
			"Invalid encryption public key signature",
		);
		expect(stdout.text()).toBe("");
	});

	test("does not print a library stack trace for a malformed signature", async () => {
		const consoleError = spyOn(console, "error").mockImplementation(() => {});
		try {
			const failures: string[] = [];
			using _stdout = captureStdout();

			const code = await envsEncryptCommand.run(
				{
					env: ["SECRET=value"],
					pubkey: publicKey,
					signature: "ff".repeat(65),
					appId,
					kmsPubkey: kmsPublicKey,
					noNewline: false,
					interactive: false,
					json: false,
				},
				makeContext({ failures }),
			);

			expect(code).toBe(1);
			expect(failures.join("\n")).toContain(
				"Invalid encryption public key signature",
			);
			expect(consoleError).not.toHaveBeenCalled();
		} finally {
			consoleError.mockRestore();
		}
	});

	test("emits the ciphertext in the JSON success envelope with --json", async () => {
		const successes: unknown[] = [];
		using stdout = captureStdout();
		const context = {
			...makeContext({ failures: [] }),
			success(data: unknown) {
				successes.push(data);
			},
		} as CommandContext;

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				pubkey: publicKey,
				noNewline: false,
				interactive: false,
				json: true,
			},
			context,
		);

		expect(code).toBe(0);
		expect(stdout.text()).toBe("");
		expect(successes).toHaveLength(1);
		expect(successes[0]).toEqual({
			encrypted_env: expect.stringMatching(/^[0-9a-f]+$/),
		});
	});

	test("points to --pubkey when neither a CVM ID nor a public key is given", async () => {
		const failures: string[] = [];

		const code = await envsEncryptCommand.run(
			{
				env: ["SECRET=value"],
				noNewline: false,
				interactive: false,
				json: false,
			},
			makeContext({ failures }),
		);

		expect(code).toBe(1);
		expect(getClient).not.toHaveBeenCalled();
		expect(failures.join("\n")).toContain("--pubkey");
	});
});
