/**
 * `cvms start`, `stop` and `restart` retry while the CVM is busy with another
 * operation, and report every other failure at once.
 *
 * Runs the real command handlers and SDK client with only HTTP replaced.
 */

import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	jest,
	spyOn,
	test,
} from "bun:test";
import os from "node:os";
import path from "node:path";
import fs from "fs-extra";
import type { CommandContext } from "@/src/core/types";
import { cvmsRestartCommand } from "../../src/commands/cvms/restart/index";
import { cvmsStartCommand } from "../../src/commands/cvms/start/index";
import { cvmsStopCommand } from "../../src/commands/cvms/stop/index";

const CVM_ID = "0123456789abcdef0123456789abcdef";
const APP_ID = "fedcba9876543210fedcba9876543210fedcba98";
const CVM = {
	id: "cvm_1",
	name: "my-app",
	status: "running",
	teepod_id: 1,
	app_id: APP_ID,
	vm_uuid: CVM_ID,
	instance_id: null,
	vcpu: 2,
	memory: 4096,
	disk_size: 20,
	created_at: "2026-01-01T00:00:00Z",
	encrypted_env_pubkey: null,
	resource: { vcpu: 2, memory_in_gb: 4, memory_in_mb: 4096, disk_in_gb: 20 },
	gateway: {},
};
const BUSY_MESSAGE = "Another operation is already in progress for this CVM";
const busy = () =>
	Response.json(
		{ error_code: "ERR-03-015", message: BUSY_MESSAGE },
		{ status: 409 },
	);
const ENV_KEYS = [
	"PHALA_CLOUD_API_KEY",
	"PHALA_CLOUD_API_PREFIX",
	"PHALA_CLOUD_REQUESTS_PER_MINUTE",
	"PHALA_CLOUD_DIR",
] as const;

let tmpDir: string;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};
let posts = 0;
let respond: () => Response;

beforeAll(async () => {
	tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "phala-cvm-retry-"));
	for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
	process.env.PHALA_CLOUD_API_KEY = "test-key";
	process.env.PHALA_CLOUD_API_PREFIX = "http://api.invalid/api/v1";
	process.env.PHALA_CLOUD_REQUESTS_PER_MINUTE = "60000";
	process.env.PHALA_CLOUD_DIR = tmpDir;
});

afterAll(async () => {
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) delete process.env[key];
		else process.env[key] = savedEnv[key];
	}
	await fs.remove(tmpDir);
});

const spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
	posts = 0;
	spies.push(
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const method = init?.method ?? (input as Request).method ?? "GET";
			if (method.toUpperCase() !== "POST") return Response.json(CVM);
			posts += 1;
			return respond();
		}) as typeof fetch),
		spyOn(process.stderr, "write").mockImplementation(() => true),
		spyOn(process.stdout, "write").mockImplementation(() => true),
		spyOn(console, "log").mockImplementation(() => {}),
	);
	jest.useFakeTimers();
});

afterEach(() => {
	jest.useRealTimers();
	for (const spy of spies) spy.mockRestore();
	spies.length = 0;
});

const commands = [
	{ name: "start", command: cvmsStartCommand },
	{ name: "stop", command: cvmsStopCommand },
	{ name: "restart", command: cvmsRestartCommand },
];

/** Run a command, moving the fake clock forward until it settles. */
async function run(command: (typeof commands)[number]["command"]) {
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

	let exitCode: unknown;
	const done = Promise.resolve(
		command.run({} as Parameters<typeof command.run>[0], context),
	).then((code) => {
		exitCode = code;
	});
	while (exitCode === undefined) {
		await new Promise((resolve) => setImmediate(resolve));
		jest.advanceTimersByTime(3000);
	}
	await done;
	return { exitCode, failure };
}

describe.each(commands)("phala cvms $name", ({ command }) => {
	test("retries a busy CVM until the request is accepted", async () => {
		respond = () => (posts === 1 ? busy() : Response.json(CVM));

		const result = await run(command);

		expect(result).toEqual({ exitCode: 0, failure: undefined });
		expect(posts).toBe(2);
	});

	test("gives up after 100 retries with the API's message", async () => {
		respond = busy;

		const result = await run(command);

		expect(posts).toBe(101);
		expect(result.exitCode).toBe(1);
		expect(result.failure).toMatchObject({
			message: BUSY_MESSAGE,
			status: 409,
			errorCode: "ERR-03-015",
		});
	});

	test.each([
		[409, "ERR-03-037", "This CVM is protected from shutdown"],
		[400, "ERR-04-001", "Insufficient balance"],
	])("does not retry HTTP %i %s", async (status, errorCode, message) => {
		respond = () =>
			Response.json({ error_code: errorCode, message }, { status });

		const result = await run(command);

		expect(posts).toBe(1);
		expect(result.exitCode).toBe(1);
		expect(result.failure).toMatchObject({ message, status, errorCode });
	});
});
