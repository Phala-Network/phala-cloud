/**
 * Helper utilities for running CLI commands in tests
 * Provides both real execution and mocked execution modes
 */

import { execa, parseCommandString, type Options as ExecaOptions } from "execa";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { processSlot } from "@/src/test-utils/process-slot";

const CLI_PATH = path.join(__dirname, "../../../dist/index.js");
const CLI_CMD = `bun ${CLI_PATH}`;

/**
 * Stands in for Phala Cloud so these suites never reach the real API or read
 * the developer's stored profile. It answers every request the way the real
 * API answers a credential it does not accept.
 */
const fakeCloudApi = Bun.serve({
	port: 0,
	fetch: () =>
		Response.json(
			{ detail: "Invalid API key" },
			{ status: 401, statusText: "Unauthorized" },
		),
});
fakeCloudApi.unref();

/** An empty PHALA_CLOUD_DIR for one CLI process, removed when disposed. */
function cloudDir() {
	const dir = mkdtempSync(path.join(tmpdir(), "phala-interface-compat-"));
	return {
		path: dir,
		[Symbol.dispose]: () => rmSync(dir, { recursive: true, force: true }),
	};
}

export interface CommandResult {
	stdout: string;
	stderr: string;
	exitCode: number;
	success: boolean;
}

export interface RunOptions {
	expectError?: boolean;
	env?: Record<string, string>;
	timeout?: number;
	stdin?: string;
}

/**
 * Run a CLI command and return the result
 * @param command - Command string (e.g., "deploy --help")
 * @param options - Execution options
 */
export async function runCommand(
	command: string,
	options: RunOptions = {},
): Promise<CommandResult> {
	const { expectError = false, env = {}, timeout = 3000, stdin } = options;
	using dir = cloudDir();

	const execOptions = {
		reject: false, // Don't throw on non-zero exit
		timeout,
		env: {
			...process.env,
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${fakeCloudApi.port}/api/v1`,
			PHALA_CLOUD_DIR: dir.path,
			PHALA_DISABLE_UPDATE_CHECK: "1",
			...env,
		},
		input: stdin,
	} satisfies ExecaOptions;

	const fullCommand = `${CLI_CMD} ${command}`;

	try {
		const [file, ...args] = parseCommandString(fullCommand);
		using _slot = await processSlot();
		const result = await execa(file, args, execOptions);

		return {
			stdout: result.stdout,
			stderr: result.stderr,
			exitCode: result.exitCode ?? 0,
			success: result.exitCode === 0,
		};
	} catch (error) {
		// Handle timeouts and other errors
		if (error && typeof error === "object" && "isCanceled" in error) {
			// Timeout error
			return {
				stdout: "",
				stderr: "Command timed out",
				exitCode: 124, // Standard timeout exit code
				success: false,
			};
		}

		if (expectError) {
			// For other errors when we expect failure
			return {
				stdout: "",
				stderr: error instanceof Error ? error.message : String(error),
				exitCode: 1,
				success: false,
			};
		}
		throw error;
	}
}

/**
 * Help output depends only on the built CLI and the command path, so each
 * `<command> --help` runs once per test process; files share the results.
 */
const helpTexts = new Map<string, Promise<string>>();

/**
 * Run command help and return the output
 * @param command - Command to get help for (e.g., "deploy", "cvms list")
 */
export function getHelpText(command: string): Promise<string> {
	let helpText = helpTexts.get(command);
	if (!helpText) {
		helpText = runCommand(`${command} --help`).then(({ stdout }) => stdout);
		helpTexts.set(command, helpText);
	}
	return helpText;
}

/** Start every command's help concurrently, so later lookups are cached. */
export async function prefetchHelpTexts(commands: readonly string[]) {
	await Promise.all(commands.map(getHelpText));
}

/**
 * Check if a command exists by running --help
 * @param command - Command to check
 */
export async function commandExists(command: string): Promise<boolean> {
	try {
		const help = await getHelpText(command);
		return !help.toLowerCase().includes("unknown command");
	} catch {
		return false;
	}
}

/**
 * Extract flags from help text
 * @param helpText - Help text output
 */
export function extractFlags(helpText: string): string[] {
	const flagPattern = /(-[a-z]|--[a-z-]+)/gi;
	const matches = helpText.match(flagPattern);
	return matches ? [...new Set(matches)] : [];
}

/**
 * Check if help text contains a specific flag
 * @param helpText - Help text output
 * @param flag - Flag to check for (e.g., "--compose" or "-c")
 */
export function hasFlag(helpText: string, flag: string): boolean {
	return helpText.includes(flag);
}

/**
 * Parse JSON output from a command
 * @param output - Command stdout
 */
export function parseJsonOutput<T = unknown>(output: string): T {
	try {
		return JSON.parse(output);
	} catch (error) {
		throw new Error(
			`Failed to parse JSON output: ${error instanceof Error ? error.message : String(error)}\nOutput: ${output}`,
		);
	}
}
