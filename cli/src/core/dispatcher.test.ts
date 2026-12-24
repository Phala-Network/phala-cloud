import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import { getApiVersionOverride } from "./api-version";
import { dispatchCommand } from "./dispatcher";
import { cvmIdArgument, interactiveOption } from "./common-flags";
import { CommandRegistry } from "./registry";
import type { CommandDefinition } from "./types";

function makeOutput() {
	let text = "";
	const stream = {
		write: (chunk: string) => {
			text += chunk;
			return true;
		},
		isTTY: false,
	} as unknown as NodeJS.WriteStream;
	return { stream, read: () => text };
}

async function dispatch(definition: CommandDefinition, argv: string[]) {
	const registry = new CommandRegistry();
	registry.registerCommand(definition);
	const stdout = makeOutput();
	const stderr = makeOutput();
	const code = await dispatchCommand({
		registry,
		argv,
		executableName: "phala",
		version: "0.0.0",
		packageName: "phala",
		packageVersion: "0.0.0",
		runtime: "bun",
		cwd: process.cwd(),
		env: { ...process.env, PHALA_DISABLE_UPDATE_CHECK: "1" },
		stdout: stdout.stream,
		stderr: stderr.stream,
		stdin: process.stdin,
	});
	return { code, stdout: stdout.read(), stderr: stderr.read() };
}

function makeDefinition(schema: z.ZodType): CommandDefinition {
	return {
		path: ["demo"],
		meta: {
			name: "demo",
			description: "Demo command with a required argument",
			stability: "stable",
			arguments: [
				{ name: "target", required: true, target: "target", description: "x" },
			],
		},
		schema,
		run: () => 0,
	};
}

test("dispatchCommand clears a previous API pin when --api-version is omitted", async () => {
	const versions: (string | undefined)[] = [];
	const definition: CommandDefinition = {
		...makeDefinition(z.object({ target: z.string() })),
		run() {
			versions.push(getApiVersionOverride());
			return 0;
		},
	};
	const pinned = await dispatch(definition, [
		"demo",
		"abc",
		"--api-version",
		"2026-06-23",
	]);
	const unpinned = await dispatch(definition, ["demo", "abc"]);

	expect(pinned.code).toBe(0);
	expect(unpinned.code).toBe(0);
	expect(versions).toEqual(["2026-06-23", undefined]);
});

describe("dispatchCommand missing required argument", () => {
	test("prints command help and exits 0 when a required argument is absent", async () => {
		const result = await dispatch(
			makeDefinition(z.object({ target: z.string() })),
			["demo"],
		);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("Usage: phala demo");
		expect(result.stderr).toBe("");
	});

	test("still prints help when the schema uses a custom error message", async () => {
		const result = await dispatch(
			makeDefinition(
				z.object({ target: z.string({ error: "target is needed" }) }),
			),
			["demo"],
		);
		expect(result.code).toBe(0);
		expect(result.stdout).toContain("Usage: phala demo");
	});

	test("reports a validation error for an invalid value instead of help", async () => {
		const result = await dispatch(
			makeDefinition(z.object({ target: z.string().min(5) })),
			["demo", "abc"],
		);
		expect(result.code).toBe(1);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain('Invalid value for "target"');
	});
});

describe("dispatchCommand validation errors under --json", () => {
	test("reports an invalid value as the JSON failure envelope", async () => {
		const result = await dispatch(
			makeDefinition(z.object({ target: z.string().min(5) })),
			["demo", "abc", "--json"],
		);
		expect(result.code).toBe(1);
		expect(result.stderr).toBe("");
		const payload = JSON.parse(result.stdout);
		expect(payload.success).toBe(false);
		expect(payload.error).toContain('Invalid value for "target"');
	});

	test("reports an unknown option as the JSON failure envelope", async () => {
		const result = await dispatch(
			makeDefinition(z.object({ target: z.string() })),
			["demo", "abc", "--json", "--no-such-flag"],
		);
		expect(result.code).toBe(1);
		expect(result.stderr).toBe("");
		const payload = JSON.parse(result.stdout);
		expect(payload.success).toBe(false);
		expect(payload.error).toContain("no-such-flag");
	});
});

describe("dispatchCommand offlineWhenOption", () => {
	function makeOfflineDefinition(): CommandDefinition {
		return {
			path: ["demo"],
			meta: {
				name: "demo",
				description: "Demo command with an offline mode",
				stability: "stable",
				offlineWhenOption: "pubkey",
				arguments: [{ ...cvmIdArgument }],
				options: [
					{
						name: "pubkey",
						description: "Offline public key",
						type: "string",
						target: "pubkey",
					},
					interactiveOption,
				],
			},
			schema: z.object({
				cvmId: z.string().optional(),
				pubkey: z.string().optional(),
				interactive: z.boolean().default(false),
			}),
			run: () => 0,
		};
	}

	function makeTtyOutput() {
		let text = "";
		const stream = {
			write: (chunk: string) => {
				text += chunk;
				return true;
			},
			isTTY: true,
		} as unknown as NodeJS.WriteStream;
		return { stream, read: () => text };
	}

	function offlineTestEnv() {
		const env = { ...process.env };
		delete env.CI;
		delete env.PHALA_DISABLE_UPDATE_CHECK;
		env.PHALA_CLOUD_DIR = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-dispatcher-test-"),
		);
		return env;
	}

	async function dispatchOffline(argv: string[], env: NodeJS.ProcessEnv) {
		const registry = new CommandRegistry();
		registry.registerCommand(makeOfflineDefinition());
		const stdout = makeTtyOutput();
		const stderr = makeTtyOutput();
		const code = await dispatchCommand({
			registry,
			argv,
			executableName: "phala",
			version: "0.0.0",
			packageName: "phala",
			packageVersion: "0.0.0",
			runtime: "bun",
			cwd: process.cwd(),
			env,
			stdout: stdout.stream,
			stderr: stderr.stream,
			stdin: process.stdin,
		});
		return { code, stdout: stdout.read(), stderr: stderr.read() };
	}

	test("skips interactive CVM selection when the offline option is present", async () => {
		// Without the skip, --interactive would list CVMs over the API and fail
		// with an auth error before the handler ever runs.
		const env = offlineTestEnv();
		try {
			const result = await dispatchOffline(
				["demo", "--pubkey", "ab".repeat(32), "--interactive"],
				env,
			);

			expect(result.code).toBe(0);
			expect(result.stderr).toBe("");
		} finally {
			fs.rmSync(env.PHALA_CLOUD_DIR, { recursive: true, force: true });
		}
	});
});
