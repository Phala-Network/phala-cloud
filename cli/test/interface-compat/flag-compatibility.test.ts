/**
 * Flag Compatibility Tests
 *
 * Validates that all flags from v1.0.40 are still supported.
 * Tests both long-form (--flag) and short-form (-f) variations.
 */

import { describe, test, expect, setDefaultTimeout } from "bun:test";
import {
	getHelpText,
	hasFlag,
	prefetchHelpTexts,
	runCommand,
} from "./helpers/command-runner";
import { v1_0_40_interface } from "./helpers/v1-0-40-baseline";

/**
 * Test a single command's flags against v1.0.40 baseline
 */
async function testCommandFlags(
	commandPath: string,
	spec: { flags: Record<string, { long: string; short?: string }> },
) {
	const helpText = await getHelpText(commandPath);

	for (const flag of Object.values(spec.flags)) {
		// Handle special cases
		if (flag.long === "--api-key") {
			// --api-key is an alias for --api-token (works but shows as --api-token in help)
			expect(hasFlag(helpText, "--api-token")).toBe(true);
			continue;
		}

		if (flag.long === "--no-json") {
			// --no-json is a negated flag for --json (works but only --json shows in help)
			expect(hasFlag(helpText, "--json")).toBe(true);
			continue;
		}

		if (flag.long === "--env-file") {
			// --env-file is deprecated and hidden, replaced by -e/--env which supports both files and KEY=VALUE
			// The flag still works but doesn't show in help
			expect(hasFlag(helpText, "--env") || hasFlag(helpText, "-e")).toBe(true);
			continue;
		}

		if (flag.long === "--node-id" || flag.long === "--teepod-id") {
			// Numeric node/teepod IDs were replaced by physical node names.
			// deploy --node-id and cvms replicate --teepod-id are gone; --node is the replacement.
			expect(hasFlag(helpText, "--node")).toBe(true);
			continue;
		}

		if (flag.long === "--kms-id") {
			// Removed: hidden from help, and passing it fails with a migration hint
			// (never silently ignored). --kms <slug> is the replacement.
			expect(hasFlag(helpText, "--kms-id")).toBe(false);
			expect(hasFlag(helpText, "--kms")).toBe(true);
			const result = await runCommand("deploy --kms-id kms-1", {
				expectError: true,
			});
			expect(result.success).toBe(false);
			expect(result.stderr).toContain("--kms-id has been removed");
			expect(result.stderr).not.toContain("unknown or unexpected option");
			continue;
		}

		expect(hasFlag(helpText, flag.long)).toBe(true);
		if (flag.short) {
			expect(hasFlag(helpText, flag.short)).toBe(true);
		}
	}
}

// Tests run concurrently and queue for CLI process slots, so a test's clock
// includes the wait; leave room for a small CI runner.
setDefaultTimeout(30_000);

describe.concurrent("CLI Interface Compatibility - Flag Support (v1.0.40 baseline)", () => {
	describe("Top-level commands", () => {
		const commands = [
			{ path: "status", spec: v1_0_40_interface.commands.status },
			{ path: "deploy", spec: v1_0_40_interface.commands.deploy },
		];

		for (const { path, spec } of commands) {
			test(`${path} supports all v1.0.40 flags`, async () => {
				await testCommandFlags(path, spec);
			});
		}

		// NOTE: 'login' and 'completion' commands did NOT exist in v1.0.40
		// They were added in v1.1.0, so we don't test them here
		// NOTE: --no-json flag is now supported (was non-functional, now fixed)
	});

	describe("Auth subcommands", () => {
		const commands = [
			{ path: "auth status", spec: v1_0_40_interface.authCommands.status },
			{ path: "auth login", spec: v1_0_40_interface.authCommands.login },
			{ path: "auth logout", spec: v1_0_40_interface.authCommands.logout },
		];

		for (const { path, spec } of commands) {
			test(`${path} supports all v1.0.40 flags`, async () => {
				await testCommandFlags(path, spec);
			});
		}
	});

	describe("CVMs subcommands", () => {
		const commands = [
			{ path: "cvms list", spec: v1_0_40_interface.cvmsCommands.list },
			{ path: "cvms get", spec: v1_0_40_interface.cvmsCommands.get },
			{ path: "cvms delete", spec: v1_0_40_interface.cvmsCommands.delete },
			{ path: "cvms resize", spec: v1_0_40_interface.cvmsCommands.resize },
			{ path: "cvms upgrade", spec: v1_0_40_interface.cvmsCommands.upgrade },
			{
				path: "cvms replicate",
				spec: v1_0_40_interface.cvmsCommands.replicate,
			},
			{
				path: "cvms attestation",
				spec: v1_0_40_interface.cvmsCommands.attestation,
			},
		];

		for (const { path, spec } of commands) {
			test(`${path} supports all v1.0.40 flags`, async () => {
				await testCommandFlags(path, spec);
			});
		}
	});

	describe("Nodes commands", () => {
		test("nodes list supports all v1.0.40 flags", async () => {
			await testCommandFlags(
				"nodes list",
				v1_0_40_interface.nodesCommands.list,
			);
		});
	});

	describe("Config subcommands", () => {
		test("config list supports all v1.0.40 flags", async () => {
			await testCommandFlags(
				"config list",
				v1_0_40_interface.configCommands.list,
			);
		});
	});

	describe("Critical flag variations", () => {
		test("deploy supports both -c and --compose (v1.0.40 regression)", async () => {
			// This was a bug found in E2E tests - ensure it stays fixed
			const helpText = await getHelpText("deploy");

			expect(hasFlag(helpText, "--compose")).toBe(true);
			expect(hasFlag(helpText, "-c")).toBe(true);
		});

		test("deploy and cvms replicate select nodes with --node", async () => {
			await prefetchHelpTexts(["deploy", "cvms replicate"]);
			for (const cmd of ["deploy", "cvms replicate"]) {
				const helpText = await getHelpText(cmd);

				expect(hasFlag(helpText, "--node")).toBe(true);
				expect(helpText.includes("--node-id")).toBe(false);
				expect(helpText.includes("--teepod-id")).toBe(false);
			}
		});

		test("cvms resize supports --json flag (new in v1.1.0)", async () => {
			const helpText = await getHelpText("cvms resize");

			expect(hasFlag(helpText, "--json")).toBe(true);
			expect(hasFlag(helpText, "-j")).toBe(true);
		});

		// Spawns one CLI process per command; keep above the default 5s suite timeout.
		test(
			"all JSON-capable commands support both -j and --json",
			async () => {
				const jsonCommands = [
					"status",
					"cvms list",
					"cvms get",
					"cvms attestation",
					"cvms resize",
					"nodes list",
					"config list",
				];

				await prefetchHelpTexts(jsonCommands);
				for (const cmd of jsonCommands) {
					const helpText = await getHelpText(cmd);

					expect(hasFlag(helpText, "--json")).toBe(true);
					expect(hasFlag(helpText, "-j")).toBe(true);
				}
			},
			{ timeout: 30_000 },
		);
	});
});
