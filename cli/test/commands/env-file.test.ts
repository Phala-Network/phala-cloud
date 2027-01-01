/**
 * `cvms replicate --env-file` and `instances add --env-file` must read an
 * environment file the way `deploy` does.
 *
 * Runs the real command handlers against a local HTTP server and asserts the
 * variables handed to encryption.
 */

import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	mock,
	test,
} from "bun:test";
import os from "node:os";
import path from "node:path";
import fs from "fs-extra";
import type { CommandContext } from "@/src/core/types";

const realCloud = await import("@phala/cloud");
const encryptEnvVars = mock(
	async (_envs: unknown, _pubkey: string) => "encrypted",
);
mock.module("@phala/cloud", () => ({ ...realCloud, encryptEnvVars }));

const { cvmsReplicateCommand } = await import(
	"../../src/commands/cvms/replicate/index"
);
const { instancesAddCommand } = await import(
	"../../src/commands/instances/add/index"
);

const CVM_ID = "0123456789abcdef0123456789abcdef";
const APP_ID = "fedcba9876543210fedcba9876543210fedcba98";
const CVM = {
	id: CVM_ID,
	name: "my-app",
	app_id: APP_ID,
	vm_uuid: CVM_ID,
	status: "running",
	resource: { vcpu: 2, memory_in_gb: 4, memory_in_mb: 4096, disk_in_gb: 20 },
	gateway: {},
	kms_info: { encrypted_env_pubkey: "11".repeat(32) },
};
const ENV_KEYS = [
	"PHALA_CLOUD_API_KEY",
	"PHALA_CLOUD_API_PREFIX",
	"PHALA_CLOUD_REQUESTS_PER_MINUTE",
	"PHALA_CLOUD_DIR",
] as const;

let server: ReturnType<typeof Bun.serve>;
let posted: Record<string, unknown>[] = [];
let tmpDir: string;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};

beforeAll(async () => {
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			if (req.method === "POST") {
				posted.push((await req.json()) as Record<string, unknown>);
				return Response.json({ vm_uuid: CVM_ID, app_id: APP_ID });
			}
			const { pathname } = new URL(req.url);
			return Response.json(
				pathname === `/api/v1/apps/${APP_ID}/cvms` ? [CVM] : CVM,
			);
		},
	});
	tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "phala-env-file-"));
	for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
	process.env.PHALA_CLOUD_API_KEY = "test-key";
	process.env.PHALA_CLOUD_API_PREFIX = `http://127.0.0.1:${server.port}/api/v1`;
	process.env.PHALA_CLOUD_REQUESTS_PER_MINUTE = "60000";
	process.env.PHALA_CLOUD_DIR = tmpDir;
});

afterAll(async () => {
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) delete process.env[key];
		else process.env[key] = savedEnv[key];
	}
	server.stop(true);
	await fs.remove(tmpDir);
});

afterEach(() => {
	posted = [];
	encryptEnvVars.mockClear();
});

const commands = [
	{
		name: "cvms replicate",
		run: (envFile: string, context: CommandContext) =>
			cvmsReplicateCommand.run(
				{ envFile } as Parameters<typeof cvmsReplicateCommand.run>[0],
				context,
			),
	},
	{
		name: "instances add",
		run: (envFile: string, context: CommandContext) =>
			instancesAddCommand.run(
				{ envFile, appId: APP_ID } as Parameters<
					typeof instancesAddCommand.run
				>[0],
				context,
			),
	},
];

async function runWith(
	run: (typeof commands)[number]["run"],
	envFile: string,
): Promise<{ exitCode: unknown; failure: unknown }> {
	let failure: unknown;
	const context = {
		env: process.env,
		projectConfig: {},
		cvmId: { id: CVM_ID },
		stdout: { write: () => true },
		stderr: { write: () => true },
		success: () => {},
		fail: (message: string) => {
			failure = new Error(message);
		},
		failWithError: (error: unknown) => {
			failure = error;
		},
	} as unknown as CommandContext;
	const exitCode = await run(envFile, context);
	return { exitCode, failure };
}

async function writeEnvFile(content: string): Promise<string> {
	const file = path.join(tmpDir, ".env");
	await fs.writeFile(file, content);
	return file;
}

const cases = [
	["a quoted value", 'NAME="hello world"\n', "NAME", "hello world"],
	["an export prefix", "export NAME=value\n", "NAME", "value"],
	["a trailing comment", "NAME=value # note\n", "NAME", "value"],
	[
		"a multi-line value",
		'NAME="line one\nline two"\n',
		"NAME",
		"line one\nline two",
	],
	["= inside a value", "NAME=a=b==\n", "NAME", "a=b=="],
] as const;

describe.each(commands)("phala $name --env-file", ({ run }) => {
	test.each(cases)("reads %s", async (_label, content, key, value) => {
		const result = await runWith(run, await writeEnvFile(content));

		expect(result).toEqual({ exitCode: 0, failure: undefined });
		expect(encryptEnvVars.mock.calls.map(([envs]) => envs)).toEqual([
			[{ key, value }],
		]);
		expect(posted).toEqual([{ encrypted_env: "encrypted" }]);
	});

	test.each([
		["an empty file", ""],
		["a file without variables", "# only a comment\nnot a variable\n"],
	])("sends no environment for %s", async (_label, content) => {
		const result = await runWith(run, await writeEnvFile(content));

		expect(result).toEqual({ exitCode: 0, failure: undefined });
		expect(encryptEnvVars).not.toHaveBeenCalled();
		expect(posted).toEqual([{}]);
	});

	test("names the file it cannot read", async () => {
		// A directory exists but cannot be read as a file, for root too.
		const result = await runWith(run, tmpDir);

		expect(result.exitCode).toBe(1);
		expect((result.failure as Error).message).toStartWith(
			`Error reading environment file ${tmpDir}: `,
		);
		expect(posted).toEqual([]);
	});
});
