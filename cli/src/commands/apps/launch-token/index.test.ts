/**
 * Wire contract of `phala apps launch-token` against
 * /apps/{app_id}/launch-token, through the real SDK client.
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

// Other test files replace @phala/cloud, @/src/lib/client and
// @/src/utils/logger with mock.module; load fresh real instances (see
// deploy/update.test.ts).
const realCloud = await import(`${require.resolve("@phala/cloud")}?real`);
mock.module("@phala/cloud", () => ({ ...realCloud }));
const realLogger = await import(
	`${require.resolve("@/src/utils/logger")}?real`
);
mock.module("@/src/utils/logger", () => ({ ...realLogger }));
const previousClient = { ...(await import("@/src/lib/client")) };
const realClient = await import(`${require.resolve("@/src/lib/client")}?real`);
mock.module("@/src/lib/client", () => ({ ...realClient }));
afterAll(() => {
	mock.module("@/src/lib/client", () => previousClient);
});
const {
	appsLaunchTokenClearCommand,
	appsLaunchTokenDiscardCommand,
	appsLaunchTokenPromoteCommand,
	appsLaunchTokenSetCommand,
	appsLaunchTokenStageCommand,
	appsLaunchTokenStatusCommand,
} = await import("./index");

type Recorded = { method: string; path: string; body: unknown };

const APP_ID = "0123456789abcdef0123456789abcdef01234567";
const BASE = `/api/v1/apps/${APP_ID}/launch-token`;
const TOKEN = "t".repeat(32);
const HASH = "a".repeat(64);
const CVM = "11111111-1111-1111-1111-111111111111";

function status(slot: string) {
	return {
		active_hash: HASH,
		pending_hash: "b".repeat(64),
		cvms: [
			{
				vm_uuid: CVM,
				name: "web",
				launch_token_hash: slot === "none" ? null : HASH,
				slot,
				has_staged_hash_change: false,
				staged_launch_token_hash: null,
			},
		],
	};
}

function stageResult(
	dryRun: boolean,
	cvmStatus: "staged" | "error" = "staged",
) {
	return {
		target_hash: "b".repeat(64),
		dry_run: dryRun,
		cvms: [
			{
				vm_uuid: CVM,
				name: "web",
				status: cvmStatus === "error" ? "error" : dryRun ? "preview" : "staged",
				current_compose_hash: "c".repeat(64),
				preview_compose_hash: "d".repeat(64),
				needs_onchain_registration: false,
				error_code: cvmStatus === "error" ? "ERR-X" : null,
				error_message: cvmStatus === "error" ? "boom" : null,
			},
		],
	};
}

let server: ReturnType<typeof Bun.serve>;
let requests: Recorded[] = [];
let tmpDir: string;
let slot = "active";
let stageStatus: "staged" | "error" = "staged";

beforeAll(async () => {
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			const text = await req.text();
			const body = text ? JSON.parse(text) : undefined;
			requests.push({ method: req.method, path: url.pathname, body });
			if (req.method === "DELETE") return new Response(null, { status: 204 });
			if (req.method === "GET") return Response.json(status(slot));
			if (url.pathname === `${BASE}/stage`)
				return Response.json(stageResult(body.dry_run, stageStatus));
			if (url.pathname === `${BASE}/promote`)
				return Response.json({ active_hash: HASH, pending_hash: null });
			return Response.json({ launch_token: TOKEN, launch_token_hash: HASH });
		},
	});
	tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "phala-launch-token-"));
});

afterAll(async () => {
	server.stop(true);
	await fs.remove(tmpDir);
});

afterEach(() => {
	requests = [];
	slot = "active";
	stageStatus = "staged";
});

function makeContext() {
	let stdout = "";
	let failure: unknown;
	const context = {
		env: {
			PHALA_CLOUD_API_KEY: "test-key",
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
			PHALA_CLOUD_REQUESTS_PER_MINUTE: "60000",
			PHALA_CLOUD_DIR: tmpDir,
		},
		projectConfig: {},
		stdout: {
			write: (chunk: string) => {
				stdout += chunk;
				return true;
			},
		},
		stderr: { write: () => true },
		failWithError: (error: unknown) => {
			failure = error;
		},
	} as unknown as CommandContext;
	return { context, stdout: () => stdout, failure: () => failure };
}

const calls = () =>
	requests.map((r) => `${r.method} ${r.path.slice(BASE.length - 13)}`);

describe("phala apps launch-token", () => {
	test("status shows both hashes and each CVM's slot", async () => {
		const { context, stdout, failure } = makeContext();
		const exitCode = await appsLaunchTokenStatusCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(failure()).toBeUndefined();
		expect(exitCode).toBe(0);
		expect(calls()).toEqual(["GET /launch-token"]);
		expect(stdout()).toContain(`Active hash:  ${HASH}`);
		expect(stdout()).toContain(`web (${CVM})`);
		expect(stdout()).toContain("Slot: active");
	});

	test("set creates the pending token, previews, then stages and names the next commands", async () => {
		const { context, stdout, failure } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(failure()).toBeUndefined();
		expect(exitCode).toBe(0);
		expect(requests).toEqual([
			{ method: "POST", path: BASE, body: {} },
			{
				method: "POST",
				path: `${BASE}/stage`,
				body: { target: "pending", dry_run: true },
			},
			{
				method: "POST",
				path: `${BASE}/stage`,
				body: { target: "pending", dry_run: false },
			},
		]);
		expect(stdout()).toContain(TOKEN);
		expect(stdout()).toContain(HASH);
		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
		expect(stdout()).toContain(`phala apps launch-token promote ${APP_ID}`);
	});

	test("set sends a caller-supplied --token", async () => {
		const { context } = makeContext();
		await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, token: TOKEN, noStage: true },
			context,
		);

		expect(requests[0]?.body).toEqual({ launch_token: TOKEN });
	});

	test("set --no-stage only creates the pending token", async () => {
		const { context, stdout } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: true },
			context,
		);

		expect(exitCode).toBe(0);
		expect(calls()).toEqual(["POST /launch-token"]);
		expect(stdout()).toContain(`phala apps launch-token stage ${APP_ID}`);
	});

	test("set exits 1 and keeps the token output when a CVM fails to stage", async () => {
		stageStatus = "error";
		const { context, stdout } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(exitCode).toBe(1);
		expect(stdout()).toContain(TOKEN);
		expect(stdout()).toContain("ERR-X boom");
	});

	test("stage defaults to the pending target and applies no draft", async () => {
		const { context, stdout } = makeContext();
		const exitCode = await appsLaunchTokenStageCommand.run(
			{ appId: APP_ID, target: "pending", dryRun: false },
			context,
		);

		expect(exitCode).toBe(0);
		expect(requests).toEqual([
			{
				method: "POST",
				path: `${BASE}/stage`,
				body: { target: "pending", dry_run: false },
			},
		]);
		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
	});

	test("stage --dry-run prints no next steps", async () => {
		const { context, stdout } = makeContext();
		await appsLaunchTokenStageCommand.run(
			{ appId: APP_ID, target: "none", dryRun: true },
			context,
		);

		expect(requests[0]?.body).toEqual({ target: "none", dry_run: true });
		expect(stdout()).toContain("Preview (nothing stored)");
		expect(stdout()).not.toContain("Next steps");
	});

	test("promote and discard call their endpoints", async () => {
		const first = makeContext();
		expect(
			await appsLaunchTokenPromoteCommand.run({ appId: APP_ID }, first.context),
		).toBe(0);
		const second = makeContext();
		expect(
			await appsLaunchTokenDiscardCommand.run(
				{ appId: APP_ID },
				second.context,
			),
		).toBe(0);

		expect(requests.map((r) => [r.method, r.path])).toEqual([
			["POST", `${BASE}/promote`],
			["DELETE", `${BASE}/pending`],
		]);
	});

	test("clear stages the hash removal instead of deleting while a CVM carries a hash", async () => {
		const { context, stdout, failure } = makeContext();
		const exitCode = await appsLaunchTokenClearCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(failure()).toBeUndefined();
		expect(exitCode).toBe(0);
		expect(requests.map((r) => [r.method, r.path, r.body])).toEqual([
			["GET", BASE, undefined],
			["POST", `${BASE}/stage`, { target: "none", dry_run: true }],
			["POST", `${BASE}/stage`, { target: "none", dry_run: false }],
		]);
		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
		expect(stdout()).toContain(`phala apps launch-token clear ${APP_ID}`);
	});

	test("clear sends DELETE once no CVM carries a hash", async () => {
		slot = "none";
		const { context, failure } = makeContext();
		const exitCode = await appsLaunchTokenClearCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(failure()).toBeUndefined();
		expect(exitCode).toBe(0);
		expect(requests.map((r) => [r.method, r.path])).toEqual([
			["GET", BASE],
			["DELETE", BASE],
		]);
	});
});
