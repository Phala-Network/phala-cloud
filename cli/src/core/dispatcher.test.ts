import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SUPPORTED_API_VERSIONS } from "@phala/cloud";
import { z } from "zod";
import { getApiVersionOverride } from "./api-version";
import {
	cvmIdArgument,
	globalCommandOptions,
	interactiveOption,
} from "./common-flags";
import { dispatchCommand } from "./dispatcher";
import { buildCommandSchemaInput } from "./input-builder";
import { parseCommandArguments } from "./parser";
import { CommandRegistry } from "./registry";
import type { CommandDefinition } from "./types";
import { toCamelCase } from "./utils";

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

// Inspect the exported command definitions, including groups that export their
// children only in a commands array. Never import the process entry point or
// run an actual command handler.
async function loadCommands() {
	const commands = new Set<CommandDefinition>();
	const cwd = path.join(import.meta.dir, "../commands");
	function collect(value: unknown) {
		if (!value || typeof value !== "object") return;
		if ("commands" in value && Array.isArray(value.commands)) {
			for (const command of value.commands) collect(command);
		}
		if (
			"path" in value &&
			"meta" in value &&
			"run" in value &&
			"schema" in value
		) {
			commands.add(value as CommandDefinition);
		}
	}
	for (const file of new Bun.Glob("**/index.ts").scanSync({
		cwd,
		absolute: true,
	})) {
		const exports = await import(file);
		for (const value of Object.values(exports)) collect(value);
	}
	return [...commands].map((command) => ({
		...command,
		run() {
			throw new Error(`Unexpected handler: ${command.path.join(" ")}`);
		},
	}));
}

const commands = await loadCommands();

test("exported command flags agree with help, the parser and schema targets", async () => {
	expect(commands.length).toBeGreaterThan(0);
	for (const command of commands) {
		const { meta, schema } = command;
		const name = command.path.join(" ");
		const help = await dispatch(command, [...command.path, "--help"]);
		expect(help.code, name).toBe(0);
		const signatures = help.stdout
			.split("\n")
			.filter((line) => line.startsWith("  -"))
			.map((line) => line.trimStart().split(/\s{2,}/)[0]);
		const shown = new Set(signatures.flatMap((line) => line.split(/[, ]+/)));
		if (!(schema instanceof z.ZodObject))
			throw new Error(`Expected object input: ${name}`);
		// The long form is global; commands declaring interactive input must also expose -i.
		if ("interactive" in schema.shape) {
			expect(signatures, name).toContain("-i, --interactive");
		}
		// Only parse example arguments, never execute the shell or expand variables.
		for (const { value } of meta.examples ?? []) {
			if (!value.startsWith("phala ")) continue;
			const words = value.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
			const argv = words.slice(1 + command.path.length);
			const parsed = parseCommandArguments(argv, meta.options);
			// arg accepts --flag=false but actually treats it as true.
			for (const word of argv) {
				if (word === "--") break;
				const match = /^(--[\w-]+)=(true|false)$/.exec(word);
				if (
					match &&
					parsed.flagConfig.descriptors.get(match[1])?.option.type === "boolean"
				)
					expect(parsed.flags[match[1]], value).toBe(match[2] === "true");
			}
		}
		for (const option of meta.options ?? []) {
			const target = option.target ?? toCamelCase(option.name);
			const flags = [
				`--${option.name}`,
				...(option.aliases ?? []).map((alias) => `--${alias}`),
			];
			if (option.shorthand) flags.push(`-${option.shorthand}`);
			if (option.negatedName) flags.push(`--${option.negatedName}`);
			for (const flag of flags) {
				const label = `${name} ${flag}`;
				if (!option.hidden) expect(shown.has(flag), label).toBe(true);
				const args = option.type === "boolean" ? [flag] : [flag, "42"];
				const parsed = parseCommandArguments(args, meta.options);
				const input = buildCommandSchemaInput(meta, parsed);
				const value =
					option.type === "boolean"
						? flag !== `--${option.negatedName}`
						: option.type.startsWith("number")
							? 42
							: "42";
				expect(input.options, label).toEqual({
					[target]: option.type.endsWith("[]") ? [value] : value,
				});
				if (!globalCommandOptions.some((o) => o.target === target)) {
					expect(Object.hasOwn(schema.shape, target), label).toBe(true);
				}
			}
		}
	}
});

test("invalid command paths and missing flag values never reach a handler", async () => {
	for (const command of commands) {
		const name = command.path.join(" ");
		if (!command.meta.arguments?.length) {
			const result = await dispatch(command, [
				...command.path,
				"unknown-child",
			]);
			expect(result.code, name).toBe(1);
			expect(result.stderr, name).toContain("unknown-child");
		}
		for (const option of command.meta.options ?? []) {
			if (option.type === "boolean") continue;
			const flag = `--${option.name}`;
			const result = await dispatch(command, ["--json", ...command.path, flag]);
			expect(result.code, name).toBe(1);
			expect(result.stderr, name).toBe("");
			expect(JSON.parse(result.stdout), name).toMatchObject({
				success: false,
				error: expect.stringContaining(flag),
			});
		}
	}
});

test.each(["success", "fail", "failWithError"] as const)(
	"nested dispatches keep API pins and %s output modes separate",
	async (method) => {
		const inner: CommandDefinition = {
			...makeDefinition(z.object({ target: z.string() })),
			run() {
				expect(getApiVersionOverride()).toBeUndefined();
				return 0;
			},
		};
		const outer: CommandDefinition = {
			...inner,
			async run(_, context) {
				expect(getApiVersionOverride()).toBe(SUPPORTED_API_VERSIONS[0]);
				const other = await dispatch(inner, ["demo", "inner"]);
				expect(other.code).toBe(0);
				if (method === "failWithError")
					context.failWithError(new Error("outer"));
				else context[method]("outer");
				return method === "success" ? 0 : 1;
			},
		};
		const result = await dispatch(outer, [
			"demo",
			"outer",
			"--json",
			"--api-version",
			SUPPORTED_API_VERSIONS[0],
		]);
		expect(result.stderr).toBe("");
		expect(JSON.parse(result.stdout).success).toBe(method === "success");
		expect(result.stdout).toContain("outer");
	},
);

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
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-dispatcher-test-"),
		);
		return { ...env, PHALA_CLOUD_DIR: directory };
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
