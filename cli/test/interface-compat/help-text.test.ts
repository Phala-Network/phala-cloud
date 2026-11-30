/**
 * Help Text Validation Tests
 *
 * Validates that help text is complete, accurate, and consistent.
 * Ensures help text contains all necessary information for users.
 */

import { describe, test, expect, setDefaultTimeout } from "bun:test";
import { getHelpText, prefetchHelpTexts } from "./helpers/command-runner";
import { getAllCommands } from "./helpers/v1-0-40-baseline";

// Tests run concurrently and queue for CLI process slots, so a test's clock
// includes the wait; leave room for a small CI runner.
setDefaultTimeout(30_000);

describe.concurrent("CLI Interface Compatibility - Help Text (v1.0.40 baseline)", () => {
	describe("Basic help text requirements", () => {
		test("all commands have non-empty help with usage section", async () => {
			const allCommands = getAllCommands();

			await prefetchHelpTexts(allCommands);
			for (const cmd of allCommands) {
				const helpText = await getHelpText(cmd);

				expect(helpText.length).toBeGreaterThan(0);
				expect(helpText.toLowerCase()).toMatch(/usage:/i);
				expect(helpText).not.toContain("undefined");
				expect(helpText).not.toContain("[object Object]");
			}
		}, 60000);
	});

	describe("Command-specific help content", () => {
		const criticalFlags = [
			{
				cmd: "deploy",
				flags: [
					"--name",
					"--compose",
					"--env", // --env-file still works but is hidden; --env/-e is the new preferred flag
					"--vcpu",
					"--memory",
					"--disk-size",
					"--no-pre-launch-script",
				],
			},
			{
				cmd: "cvms resize",
				flags: [
					"--vcpu",
					"--memory",
					"--disk-size",
					"--allow-restart",
					"--yes",
				],
			},
		];

		for (const { cmd, flags } of criticalFlags) {
			test(`${cmd} documents critical flags`, async () => {
				const helpText = await getHelpText(cmd);

				for (const flag of flags) {
					expect(helpText).toContain(flag);
				}

				// Flag descriptions should be present (not just flag names)
				const lines = helpText.split("\n");
				const flagLines = lines.filter((line) =>
					flags.some((f) => line.includes(f)),
				);
				for (const line of flagLines) {
					expect(line.length).toBeGreaterThan(20);
				}
			});
		}
	});

	test("deploy help explains no-script and empty-file behavior", async () => {
		const helpText = await getHelpText("deploy");

		expect(helpText).toContain(
			"Deploy without any pre-launch script (do not use the Phala Cloud default)",
		);
		expect(helpText).toContain("an empty file uses the Phala Cloud default");
	});

	describe("Group help shows subcommands", () => {
		const groups = [
			{
				group: "cvms",
				subcommands: [
					"list",
					"get",
					"delete",
					"start",
					"stop",
					"restart",
					"resize",
					"upgrade",
					"replicate",
					"attestation",
					"logs",
					"serial-logs",
				],
			},
			{ group: "auth", subcommands: ["login", "logout", "status"] },
		];

		for (const { group, subcommands } of groups) {
			test(`${group} help lists all subcommands`, async () => {
				const helpText = await getHelpText(group);

				for (const sub of subcommands) {
					expect(helpText).toContain(sub);
				}
			});
		}

		test("main help shows command groups", async () => {
			const helpText = await getHelpText("");

			// Current help format uses group labels like "Deploy:", "Manage:", etc.
			// instead of a generic "Commands:" header
			expect(helpText.toLowerCase()).toMatch(/deploy:|manage:|profile/i);
		});
	});
});
