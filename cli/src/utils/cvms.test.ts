/**
 * waitForCvmReady against a local HTTP server and the real SDK client.
 */

import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	mock,
	spyOn,
	test,
} from "bun:test";
import type { CommandContext } from "@/src/core/types";

// Other test files replace @phala/cloud and @/src/lib/client with
// mock.module; load fresh real instances, as deploy/create.test.ts does.
const realCloud = await import(`${require.resolve("@phala/cloud")}?real`);
mock.module("@phala/cloud", () => ({ ...realCloud }));
const previousClient = { ...(await import("@/src/lib/client")) };
const realClient = await import(`${require.resolve("@/src/lib/client")}?real`);
mock.module("@/src/lib/client", () => ({ ...realClient }));
afterAll(() => {
	mock.module("@/src/lib/client", () => previousClient);
});
const {
	CVM_POLL_INTERVAL_MS,
	CVM_PROGRESS_INTERVAL_MS,
	waitForCvmCreated,
	waitForCvmOperation,
	waitForCvmPowerChange,
	waitForCvmReady,
} = await import("./cvms");
const { getClient } = await import("@/src/lib/client");
const { logger } = await import("./logger");

const CVM_ID = "0123456789abcdef0123456789abcdef";

interface QueuedResponse {
	readonly status?: number;
	readonly headers?: Record<string, string>;
	readonly delayMs?: number;
	readonly body: unknown;
}

let server: ReturnType<typeof Bun.serve>;
let statuses: string[] = [];
let responses: QueuedResponse[] = [];
let reads = 0;

function cvmInfo(
	status: string,
	extra: Record<string, unknown> = {},
): Record<string, unknown> {
	return {
		id: CVM_ID,
		vm_uuid: CVM_ID,
		name: "my-app",
		app_id: "abc",
		status,
		in_progress: false,
		resource: { memory_in_mb: 4096 },
		gateway: {},
		...extra,
	};
}

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		async fetch() {
			const queued = responses[Math.min(reads, responses.length - 1)];
			if (queued) {
				reads += 1;
				if (queued.delayMs) {
					await new Promise((resolve) => setTimeout(resolve, queued.delayMs));
				}
				return Response.json(queued.body, {
					status: queued.status,
					headers: queued.headers,
				});
			}
			const status = statuses[Math.min(reads++, statuses.length - 1)];
			return Response.json(cvmInfo(status));
		},
	});
});

afterAll(() => {
	server.stop(true);
});

// The poll loop runs for real against the server; only the pause between
// polls is shortened. Deadlines and every other timer keep their real length.
const nativeSetTimeout = globalThis.setTimeout;
let shortPollInterval: ReturnType<typeof spyOn> | undefined;
beforeEach(() => {
	shortPollInterval = spyOn(globalThis, "setTimeout").mockImplementation(((
		fn,
		delay,
		...args
	) =>
		nativeSetTimeout(
			fn,
			delay === CVM_POLL_INTERVAL_MS ? 1 : delay,
			...args,
		)) as typeof setTimeout);
});

afterEach(() => {
	shortPollInterval?.mockRestore();
	statuses = [];
	responses = [];
	reads = 0;
});

const context = () =>
	({
		env: {
			PHALA_CLOUD_API_KEY: "test-key",
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
			PHALA_CLOUD_REQUESTS_PER_MINUTE: "60000",
		},
		projectConfig: {},
	}) as unknown as CommandContext;

describe("waitForCvmReady", () => {
	test("reports the time since the wait started, not since this phase", async () => {
		statuses = ["running"];
		const success = spyOn(logger, "success").mockImplementation(() => {});
		try {
			await waitForCvmReady(
				CVM_ID,
				20000,
				context(),
				"running",
				false,
				undefined,
				Date.now() - 95_000,
			);
			expect(success).toHaveBeenCalledWith("CVM is ready (took 95s)");
		} finally {
			success.mockRestore();
		}
	});

	test("keeps waiting for running when the CVM starts from error (cvms restart)", async () => {
		// The first poll still sees the status from before the restart.
		statuses = ["error", "error", "running"];

		await waitForCvmReady(CVM_ID, 20000, context());

		expect(reads).toBe(3);
	}, 25000);

	test("rejects at once on error when failOnError is set", async () => {
		statuses = ["error", "running"];

		await expect(
			waitForCvmReady(CVM_ID, 20000, context(), "running", true),
		).rejects.toThrow("CVM is in error state");
		expect(reads).toBe(1);
	});

	test("polls once when the budget is already spent", async () => {
		// The operation wait can use up the shared deadline before this starts.
		statuses = ["running"];

		await waitForCvmReady(CVM_ID, -1000, context());

		expect(reads).toBe(1);
	});

	test("keeps polling after a rate limit response", async () => {
		responses = [
			{
				status: 429,
				headers: { "Retry-After": "0" },
				body: { detail: "Rate limit exceeded" },
			},
			{
				status: 429,
				headers: { "Retry-After": "0" },
				body: { detail: "Rate limit exceeded" },
			},
			{ body: cvmInfo("running") },
		];

		await waitForCvmReady(CVM_ID, 5000, context());

		expect(reads).toBe(3);
	});
});

describe("waitForCvmOperation", () => {
	test.each(["completed", "failed", "cancelled"])(
		"ignores an unknown status and only stops at %s",
		async (status) => {
			responses = [
				{
					body: {
						items: [
							{ correlation_id: "other-operation", status: "completed" },
							{ correlation_id: "correlation-id", status: "next_stage" },
						],
					},
				},
				{
					body: {
						items: [
							{
								correlation_id: "correlation-id",
								status,
								error_message: "terminal operation",
							},
						],
					},
				},
			];
			const client = await getClient(context());
			const result = waitForCvmOperation(
				client,
				CVM_ID,
				"correlation-id",
				5000,
			);
			if (status === "completed") await expect(result).resolves.toBeUndefined();
			else
				await expect(result).rejects.toThrow(
					`Update ${status}: terminal operation`,
				);
			expect(reads).toBe(2);
		},
	);

	test("stops an in-flight poll when the overall timeout expires", async () => {
		responses = [
			{
				delayMs: 200,
				body: { items: [{ status: "completed" }] },
			},
		];
		const client = await getClient(context());
		const startedAt = Date.now();

		await expect(
			waitForCvmOperation(client, CVM_ID, "correlation-id", 20),
		).rejects.toThrow("Timeout waiting for the update operation to finish");

		expect(Date.now() - startedAt).toBeLessThan(150);
	});

	test("keeps polling after a rate limit response", async () => {
		responses = [
			{
				status: 429,
				headers: { "Retry-After": "0" },
				body: { detail: "Rate limit exceeded" },
			},
			{
				status: 429,
				headers: { "Retry-After": "0" },
				body: { detail: "Rate limit exceeded" },
			},
			{ body: { items: [{ status: "completed" }] } },
		];
		const client = await getClient(context());

		await waitForCvmOperation(client, CVM_ID, "correlation-id", 5000);

		expect(reads).toBe(3);
	});
});

describe("waitForCvmOperation progress", () => {
	const operations = (...statuses: string[]): QueuedResponse[] =>
		statuses.map((status) => ({
			body: { items: [{ correlation_id: "correlation-id", status }] },
		}));

	test("prints the operation status only when it changes", async () => {
		responses = operations(
			"pending",
			"pending",
			"running",
			"running",
			"completed",
		);
		const info = spyOn(logger, "info").mockImplementation(() => {});
		try {
			const client = await getClient(context());
			await waitForCvmOperation(client, CVM_ID, "correlation-id", 5000);
			const lines = info.mock.calls.map(([message]) => message);
			expect(lines).toEqual([
				"  [0s] update operation: pending",
				"  [0s] update operation: running",
			]);
		} finally {
			info.mockRestore();
		}
	});

	test("repeats an unchanged status after the progress interval", async () => {
		responses = operations("running", "running", "running", "completed");
		const info = spyOn(logger, "info").mockImplementation(() => {});
		let clock = 1_000_000;
		const now = spyOn(Date, "now").mockImplementation(() => {
			clock += CVM_PROGRESS_INTERVAL_MS / 2 + 1;
			return clock;
		});
		try {
			const client = await getClient(context());
			await waitForCvmOperation(client, CVM_ID, "correlation-id", 3_600_000);
			const lines = info.mock.calls.map(([message]) => message);
			expect(lines.length).toBeGreaterThanOrEqual(2);
			expect(lines.every((line) => line.endsWith("operation: running"))).toBe(
				true,
			);
		} finally {
			now.mockRestore();
			info.mockRestore();
		}
	});
});

describe("waitForCvmPowerChange", () => {
	test("follows the operation, then waits for the target state", async () => {
		responses = [
			{
				body: {
					items: [{ correlation_id: "correlation-id", status: "completed" }],
				},
			},
			{ body: cvmInfo("stopped") },
		];
		const success = spyOn(logger, "success").mockImplementation(() => {});
		try {
			const client = await getClient(context());
			await waitForCvmPowerChange(
				client,
				CVM_ID,
				"correlation-id",
				context(),
				"Stop",
			);
			expect(reads).toBe(2);
			expect(success).toHaveBeenCalledTimes(1);
		} finally {
			success.mockRestore();
		}
	});

	test("fails with the operation error when the start fails", async () => {
		responses = [
			{
				body: {
					items: [
						{
							correlation_id: "correlation-id",
							status: "failed",
							error_message: "boot failed",
						},
					],
				},
			},
		];
		const client = await getClient(context());
		await expect(
			waitForCvmPowerChange(
				client,
				CVM_ID,
				"correlation-id",
				context(),
				"Start",
			),
		).rejects.toThrow("Start failed: boot failed");
	});

	test("waits on the CVM status alone when no operation ID is returned", async () => {
		statuses = ["running", "stopped"];
		const client = await getClient(context());

		await waitForCvmPowerChange(client, CVM_ID, null, context(), "Stop");

		expect(reads).toBe(2);
	});
});

describe("waitForCvmCreated", () => {
	test("retries the initial operation lookup after a rate limit response", async () => {
		responses = [
			{
				status: 429,
				headers: { "Retry-After": "0" },
				body: { detail: "Rate limit exceeded" },
			},
			{
				status: 429,
				headers: { "Retry-After": "0" },
				body: { detail: "Rate limit exceeded" },
			},
			{
				body: cvmInfo("starting", {
					progress: { correlation_id: "correlation-id" },
				}),
			},
			{ body: { items: [{ status: "completed" }] } },
			{ body: cvmInfo("running") },
		];
		const client = await getClient(context());

		await waitForCvmCreated(client, CVM_ID, context(), 5000);

		expect(reads).toBe(5);
	});
});
