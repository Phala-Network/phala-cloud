/**
 * Wire contract of `phala gpu-policy` against GET and PATCH /cvms/{id} and
 * the draft endpoint.
 *
 * Runs the real command handlers and SDK client against a local HTTP server
 * and asserts the requests that reach it.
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
import { Readable } from "node:stream";
import fs from "fs-extra";
import type { CommandContext } from "@/src/core/types";

// Other test files replace @phala/cloud and @/src/lib/client with
// mock.module, and bun keeps module mocks for the rest of the process. Load
// fresh real instances for this file so it talks to the local server through
// the real SDK client. See update-commands.test.ts for the full explanation.
const realCloud = await import(`${require.resolve("@phala/cloud")}?real`);
mock.module("@phala/cloud", () => ({ ...realCloud }));
const realJsonMode: typeof import("@/src/core/json-mode") = await import(
	`${require.resolve("@/src/core/json-mode")}?real`
);
mock.module("@/src/core/json-mode", () => ({ ...realJsonMode }));
const realLogger: typeof import("@/src/utils/logger") = await import(
	`${require.resolve("@/src/utils/logger")}?real`
);
mock.module("@/src/utils/logger", () => ({ ...realLogger }));
const previousClient = { ...(await import("@/src/lib/client")) };
const realClient = await import(`${require.resolve("@/src/lib/client")}?real`);
mock.module("@/src/lib/client", () => ({ ...realClient }));
afterAll(() => {
	mock.module("@/src/lib/client", () => previousClient);
});
const { gpuPolicyCommands } = await import("./index");

const [showCommand, setCommand, resetCommand] = gpuPolicyCommands.commands;

type Recorded = {
	method: string;
	path: string;
	body: Record<string, unknown> | undefined;
};

const CVM_ID = "0123456789abcdef0123456789abcdef";
const VM_UUID = "11111111-2222-4333-8444-555555555555";
const APP_ID = "fedcba9876543210fedcba9876543210fedcba98";
// The SDK sends the UUID without dashes.
const CVM_PATH = `/api/v1/cvms/${VM_UUID.replaceAll("-", "")}`;
const ENV_KEYS = [
	"PHALA_CLOUD_API_KEY",
	"PHALA_CLOUD_API_PREFIX",
	"PHALA_CLOUD_REQUESTS_PER_MINUTE",
	"PHALA_CLOUD_DIR",
] as const;

let server: ReturnType<typeof Bun.serve>;
let requests: Recorded[] = [];
let tmpDir: string;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};

// What the server reports for the CVM; each test sets what it needs.
let cvmStatus = "running";
let storedPolicy: Record<string, unknown> | undefined;
let osName = "dstack-0.6.5";
let draftEntries: Array<Record<string, unknown>> = [];
let patchResponse: (() => Response) | undefined;

beforeAll(async () => {
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			const text = await req.text();
			requests.push({
				method: req.method,
				path: url.pathname,
				body: text ? JSON.parse(text) : undefined,
			});
			if (url.pathname.endsWith("/gpu-status"))
				return Response.json({
					observed: [{ slot: "0000:18:00.0", cc_mode: "on" }],
				});
			if (url.pathname.endsWith("/draft")) {
				if (req.method === "PATCH")
					return Response.json({
						base_compose_hash: "aa",
						current_compose_hash: "aa",
						preview_compose_hash: "bb",
						patch: {},
						entries: [
							{
								id: "entry-1",
								user_id: "u1",
								username: "alice",
								staged_at: "2026-12-01T00:00:00Z",
								patch: {},
								diff: "",
							},
						],
					});
				if (draftEntries.length === 0)
					return Response.json({ detail: "No draft" }, { status: 404 });
				return Response.json({
					base_compose_hash: "aa",
					current_compose_hash: "aa",
					preview_compose_hash: "bb",
					patch: {},
					entries: draftEntries,
				});
			}
			if (url.pathname.endsWith("/operations"))
				return Response.json({
					items: [{ correlation_id: "corr-1", status: "completed" }],
				});
			if (req.method === "GET")
				return Response.json({
					id: CVM_ID,
					vm_uuid: VM_UUID,
					name: "gpu-app",
					app_id: APP_ID,
					status: cvmStatus,
					resource: {
						vcpu: 8,
						memory_in_gb: 64,
						memory_in_mb: 65536,
						disk_in_gb: 100,
					},
					gateway: {},
					os: { name: osName, version: null },
					gpu: { product_id: null, gpus: 8, cc_mode: { expected: "on" } },
					compose_file:
						storedPolicy === undefined
							? { name: "gpu-app" }
							: { name: "gpu-app", requirements: { gpu_policy: storedPolicy } },
				});
			return (
				patchResponse?.() ??
				Response.json(
					{
						message: "CVM update initiated",
						correlation_id: "corr-1",
						status: "in_progress",
					},
					{ status: 202 },
				)
			);
		},
	});
	tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "phala-gpu-policy-"));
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
	requests = [];
	cvmStatus = "running";
	storedPolicy = undefined;
	osName = "dstack-0.6.5";
	draftEntries = [];
	patchResponse = undefined;
});

function makeContext(stdin: string | undefined = undefined) {
	let failure: unknown;
	let success: unknown;
	let stdout = "";
	let stderr = "";
	const context = {
		env: process.env,
		cwd: tmpDir,
		projectConfig: {},
		cvmId: { id: CVM_ID },
		// Not a TTY: nothing can be confirmed interactively.
		stdin: Readable.from(stdin === undefined ? [] : [stdin]),
		stdout: {
			write: (chunk: string) => {
				stdout += chunk;
				return true;
			},
		},
		stderr: {
			write: (chunk: string) => {
				stderr += chunk;
				return true;
			},
		},
		success: (data: unknown) => {
			success = data;
		},
		fail: (message: string) => {
			failure = new Error(message);
		},
		failWithError: (error: unknown) => {
			failure = error;
		},
	} as unknown as CommandContext;
	return {
		context,
		failure: () => failure as Error | undefined,
		success: () => success as Record<string, unknown> | undefined,
		stdout: () => stdout,
		stderr: () => stderr,
	};
}

type RunInput = Record<string, unknown>;

async function run(
	command: (typeof gpuPolicyCommands.commands)[number],
	input: RunInput,
	stdin?: string,
) {
	const ctx = makeContext(stdin);
	const exitCode = await command.run(
		{ json: true, ...input } as never,
		ctx.context,
	);
	return { exitCode, ...ctx };
}

function patches(): Recorded[] {
	return requests.filter((r) => r.method === "PATCH");
}

describe("phala gpu-policy set", () => {
	test("sends the attestation-off preset as the whole policy", async () => {
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
		});

		expect(result.failure()).toBeUndefined();
		expect(result.exitCode).toBe(0);
		expect(patches()).toEqual([
			{
				method: "PATCH",
				path: CVM_PATH,
				body: {
					compose: { requirements: { gpu_policy: { attest_gpu: false } } },
				},
			},
		]);
		expect(result.success()).toMatchObject({
			vm_uuid: VM_UUID,
			status: "in_progress",
			correlation_id: "corr-1",
			gpu_policy: { attest_gpu: false },
		});
	});

	test("sends the devtools preset", async () => {
		const result = await run(setCommand, { preset: "devtools", yes: true });

		expect(result.exitCode).toBe(0);
		expect(patches()[0]?.body).toEqual({
			compose: {
				requirements: {
					gpu_policy: { allow_devtools: true, attest_gpu: false },
				},
			},
		});
		expect(result.stderr()).toContain(
			"GPU memory is not confidential and GPU attestation is skipped",
		);
	});

	test("replaces the stored policy as a whole instead of merging", async () => {
		storedPolicy = { attest_gpu: false, allow_devtools: true };
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
		});

		expect(result.exitCode).toBe(0);
		expect(patches()[0]?.body).toEqual({
			compose: { requirements: { gpu_policy: { attest_gpu: false } } },
		});
	});

	test("sends --file exactly as written, explicit defaults included", async () => {
		const file = path.join(tmpDir, "policy.json");
		await fs.writeFile(file, '{"rego": "package policy", "attest_gpu": true}');
		const result = await run(setCommand, { file, yes: true });

		expect(result.exitCode).toBe(0);
		expect(patches()[0]?.body).toEqual({
			compose: {
				requirements: {
					gpu_policy: { rego: "package policy", attest_gpu: true },
				},
			},
		});
	});

	test("reads the policy from stdin with --stdin and --yes", async () => {
		const result = await run(
			setCommand,
			{ stdin: true, yes: true },
			'{"attest_gpu": false}',
		);

		expect(result.failure()).toBeUndefined();
		expect(patches()[0]?.body).toEqual({
			compose: { requirements: { gpu_policy: { attest_gpu: false } } },
		});
	});

	test("reads the policy from stdin with --file -", async () => {
		const result = await run(
			setCommand,
			{ file: "-", yes: true },
			'{"allow_debug": true}',
		);

		expect(result.failure()).toBeUndefined();
		expect(patches()[0]?.body).toEqual({
			compose: { requirements: { gpu_policy: { allow_debug: true } } },
		});
	});

	test("needs --yes when stdin carries the policy", async () => {
		const result = await run(
			setCommand,
			{ stdin: true },
			'{"attest_gpu": false}',
		);

		expect(result.exitCode).toBe(1);
		expect(result.failure()?.message).toContain("Pass --yes");
		expect(requests).toEqual([]);
	});

	test("needs --yes when it cannot ask", async () => {
		const result = await run(setCommand, { preset: "attestation-off" });

		expect(result.exitCode).toBe(1);
		expect(result.failure()?.message).toContain("Pass --yes");
		expect(patches()).toEqual([]);
	});

	test("makes no change when the stored policy already matches", async () => {
		storedPolicy = { attest_gpu: false };
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
		});

		expect(result.exitCode).toBe(0);
		expect(result.success()).toMatchObject({ status: "no_change" });
		expect(patches()).toEqual([]);
	});

	test("treats a different key set as a change", async () => {
		storedPolicy = { attest_gpu: false, allow_devtools: false };
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
		});

		expect(result.exitCode).toBe(0);
		expect(patches()).toHaveLength(1);
	});

	test("keeps a stopped CVM stopped and says how to start it", async () => {
		cvmStatus = "stopped";
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
			json: false,
		});

		expect(result.exitCode).toBe(0);
		expect(patches()).toHaveLength(1);
		expect(result.stdout()).toContain(
			`The CVM is stopped and stays stopped. Start it with: phala cvms start ${VM_UUID}`,
		);
	});

	test("waits for the operation with --wait", async () => {
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
			wait: true,
		});

		expect(result.exitCode).toBe(0);
		expect(result.success()).toMatchObject({ status: "completed" });
		expect(
			requests.some(
				(r) => r.method === "GET" && r.path.endsWith("/operations"),
			),
		).toBe(true);
	});

	test("stages the change in the draft with --stage and does not patch the CVM", async () => {
		const result = await run(setCommand, {
			preset: "devtools",
			yes: true,
			stage: true,
		});

		expect(result.failure()).toBeUndefined();
		expect(result.exitCode).toBe(0);
		expect(patches()).toEqual([
			{
				method: "PATCH",
				path: `${CVM_PATH}/draft`,
				body: {
					compose: {
						requirements: {
							gpu_policy: { allow_devtools: true, attest_gpu: false },
						},
					},
				},
			},
		]);
		expect(result.success()).toMatchObject({
			status: "staged",
			next_command: `phala cvms draft apply ${VM_UUID}`,
		});
	});

	test("prints the on-chain follow-up command for a prepared update", async () => {
		patchResponse = () =>
			Response.json(
				{
					error_code: "ERR-01-005",
					message: "Compose hash registration required",
					details: [
						{ field: "compose_hash", value: "abc123" },
						{ field: "app_id", value: APP_ID },
						{ field: "device_id", value: "dev-1" },
						{
							field: "kms_info",
							value: {
								id: "1",
								slug: "base",
								url: "https://kms.example.com",
								version: "1.0.0",
								chain_id: 8453,
								kms_contract_address: "0xkms",
								gateway_app_id: "0xgateway",
							},
						},
					],
				},
				{ status: 465 },
			);
		const result = await run(setCommand, {
			preset: "attestation-off",
			yes: true,
			prepareOnly: true,
			json: false,
		});

		expect(result.exitCode).toBe(0);
		expect(result.stdout()).toContain(
			`phala gpu-policy set --cvm-id ${VM_UUID} --yes --compose-hash 0xabc123 --transaction-hash <tx-hash>`,
		);
	});

	test("rejects --stage with --prepare-only", async () => {
		const result = await run(setCommand, {
			preset: "devtools",
			yes: true,
			stage: true,
			prepareOnly: true,
		});

		expect(result.exitCode).toBe(1);
		expect(result.failure()?.message).toContain("--stage");
		expect(requests).toEqual([]);
	});

	test.each([
		["no source", {}, "Pass a preset"],
		[
			"two sources",
			{ preset: "devtools", file: "policy.json" },
			"exactly one of a preset, --file or --stdin",
		],
		[
			"an unknown preset",
			{ preset: "cc-off" },
			'Unknown GPU policy preset "cc-off"',
		],
		[
			"--stdin with --file",
			{ stdin: true, file: "policy.json" },
			"--stdin cannot be combined with --file",
		],
		[
			"a policy with --compose-hash",
			{
				preset: "devtools",
				composeHash: "0xabc",
				transactionHash: "0xdef",
			},
			"Confirm the prepared update without a preset",
		],
	])("rejects %s before any request", async (_name, input, message) => {
		const result = await run(setCommand, { yes: true, ...input });

		expect(result.exitCode).toBe(1);
		expect(result.failure()?.message).toContain(message);
		expect(requests).toEqual([]);
	});

	test.each([
		["{}", 'Use "phala gpu-policy reset"'],
		["null", 'Use "phala gpu-policy reset"'],
		["[]", "must be a JSON object"],
		["not json", "not valid JSON"],
		['{"rego": null}', "rego"],
		['{"rego": "  "}', "rego must not be empty"],
		['{"attest_gpu": null}', "attest_gpu"],
		['{"attest_gpu": "no"}', "attest_gpu"],
		['{"attest_gpus": false}', "attest_gpus"],
	])(
		"refuses the policy file %p without sending it",
		async (content, message) => {
			const file = path.join(tmpDir, "bad-policy.json");
			await fs.writeFile(file, content);
			const result = await run(setCommand, { file, yes: true });

			expect(result.exitCode).toBe(1);
			expect(result.failure()?.message).toContain(message);
			expect(requests).toEqual([]);
		},
	);
});

describe("phala gpu-policy reset", () => {
	test("sends null to return to the default policy", async () => {
		storedPolicy = { attest_gpu: false };
		const result = await run(resetCommand, { yes: true });

		expect(result.failure()).toBeUndefined();
		expect(result.exitCode).toBe(0);
		expect(patches()).toEqual([
			{
				method: "PATCH",
				path: CVM_PATH,
				body: { compose: { requirements: { gpu_policy: null } } },
			},
		]);
	});

	test("makes no change when no policy is stored", async () => {
		const result = await run(resetCommand, { yes: true });

		expect(result.exitCode).toBe(0);
		expect(result.success()).toMatchObject({ status: "no_change" });
		expect(patches()).toEqual([]);
	});

	test("resets a stored empty object, which measures like no policy", async () => {
		storedPolicy = {};
		const result = await run(resetCommand, { yes: true });

		expect(result.exitCode).toBe(0);
		expect(patches()[0]?.body).toEqual({
			compose: { requirements: { gpu_policy: null } },
		});
	});

	test("stages the reset with --stage", async () => {
		storedPolicy = { attest_gpu: false };
		const result = await run(resetCommand, { yes: true, stage: true });

		expect(result.exitCode).toBe(0);
		expect(patches()).toEqual([
			{
				method: "PATCH",
				path: `${CVM_PATH}/draft`,
				body: { compose: { requirements: { gpu_policy: null } } },
			},
		]);
	});
});

describe("phala gpu-policy show", () => {
	test("reports the policy, configuration, GPU modes and staged changes", async () => {
		storedPolicy = { allow_devtools: true, attest_gpu: false };
		draftEntries = [
			{
				id: "entry-1",
				user_id: "u1",
				username: "alice",
				staged_at: "2026-12-01T00:00:00Z",
				patch: { compose: { requirements: { gpu_policy: null } } },
				diff: "",
			},
			{
				id: "entry-2",
				user_id: "u1",
				username: "alice",
				staged_at: "2026-12-01T00:01:00Z",
				patch: { docker_compose_file: "services: {}" },
				diff: "",
			},
		];
		const result = await run(showCommand, {});

		expect(result.failure()).toBeUndefined();
		expect(result.exitCode).toBe(0);
		expect(result.success()).toEqual({
			name: "gpu-app",
			vm_uuid: VM_UUID,
			gpu_policy: { allow_devtools: true, attest_gpu: false },
			gpu_policy_declared: true,
			configuration: "devtools",
			expected_cc_mode: "on",
			observed_cc_mode: [{ slot: "0000:18:00.0", cc_mode: "on" }],
			os_image: "dstack-0.6.5",
			os_supports_gpu_policy: true,
			staged_changes: [
				{
					entry_id: "entry-1",
					staged_by: "alice",
					staged_at: "2026-12-01T00:00:00Z",
					gpu_policy: null,
				},
			],
		});
		expect(patches()).toEqual([]);
	});

	test("shows the default policy when none is stored", async () => {
		osName = "dstack-0.5.3";
		const result = await run(showCommand, { json: false });

		expect(result.exitCode).toBe(0);
		expect(result.stdout()).toContain("GPU policy: not set");
		expect(result.stdout()).toContain("Configuration: Default");
		expect(result.stdout()).toContain("Expected GPU mode: on");
		expect(result.stdout()).toContain("0000:18:00.0: on");
		expect(result.stdout()).toContain(
			"dstack-0.5.3 (GPU policy needs dstack 0.6.0 or later)",
		);
		expect(result.stdout()).toContain("Staged GPU policy changes: none");
	});
});
