/**
 * Tests for the dispatcher's offlineWhenOption meta field: when the option is
 * present, the npm update check must not start — offline commands must never
 * reach registry.npmjs.org.
 *
 * checkForUpdates is mocked; the mock fails the test if it runs in offline
 * mode. Everything else (parser, schema input builder, dispatch flow) is real.
 */

import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const realUpdateCheck = await import(
	`${require.resolve("./update-check")}?dispatcher-offline-real`
);

const checkForUpdates = mock(() => Promise.resolve(null));
mock.module("./update-check", () => ({
	...realUpdateCheck,
	checkForUpdates,
}));

const { dispatchCommand } = await import("./dispatcher");
const { CommandRegistry } = await import("./registry");
const { z } = await import("zod");
import type { CommandDefinition } from "./types";

afterAll(() => {
	mock.module("./update-check", () => ({ ...realUpdateCheck }));
});

beforeEach(() => {
	checkForUpdates.mockClear();
});

function makeOfflineDefinition(): CommandDefinition {
	return {
		path: ["demo"],
		meta: {
			name: "demo",
			description: "Demo command with an offline mode",
			stability: "stable",
			offlineWhenOption: "pubkey",
			options: [
				{
					name: "pubkey",
					description: "Offline public key",
					type: "string",
					target: "pubkey",
				},
			],
		},
		schema: z.object({
			pubkey: z.string().optional(),
		}),
		run: () => 0,
	};
}

async function dispatchOffline(argv: string[]) {
	const registry = new CommandRegistry();
	registry.registerCommand(makeOfflineDefinition());
	let stdout = "";
	let stderr = "";
	const stream = (capture: (chunk: string) => void) =>
		({
			write: (chunk: string) => {
				capture(String(chunk));
				return true;
			},
			isTTY: true,
		}) as unknown as NodeJS.WriteStream;
	const code = await dispatchCommand({
		registry,
		argv,
		executableName: "phala",
		version: "0.0.0",
		packageName: "phala",
		packageVersion: "0.0.0",
		runtime: "bun",
		cwd: process.cwd(),
		env: process.env,
		stdout: stream((chunk) => (stdout += chunk)),
		stderr: stream((chunk) => (stderr += chunk)),
		stdin: process.stdin,
	});
	return { code, stdout, stderr };
}

describe("dispatchCommand offlineWhenOption update check", () => {
	test("does not start the update check when the offline option is present", async () => {
		const result = await dispatchOffline(["demo", "--pubkey", "ab".repeat(32)]);

		expect(result.code).toBe(0);
		expect(checkForUpdates).not.toHaveBeenCalled();
	});

	test("does not start the update check when the offline option uses equals form", async () => {
		const result = await dispatchOffline([
			"demo",
			`--pubkey=${"ab".repeat(32)}`,
		]);

		expect(result.code).toBe(0);
		expect(checkForUpdates).not.toHaveBeenCalled();
	});

	test("starts the update check when the offline option is absent", async () => {
		const result = await dispatchOffline(["demo"]);

		expect(result.code).toBe(0);
		expect(checkForUpdates).toHaveBeenCalledTimes(1);
	});
});
