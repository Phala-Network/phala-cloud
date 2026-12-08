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
import { setJsonMode } from "@/src/core/json-mode";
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
type StatusCvm = ReturnType<typeof cvmStatus>;

const APP_ID = "0123456789abcdef0123456789abcdef01234567";
const BASE = `/api/v1/apps/${APP_ID}/launch-token`;
const TOKEN = "t".repeat(32);
const HASH = "a".repeat(64);
const PENDING = "b".repeat(64);
const CVM = "11111111-1111-1111-1111-111111111111";
const CVM2 = "22222222-2222-2222-2222-222222222222";

function cvmStatus(
	vmUuid: string,
	slot: string,
	staged: string | null | undefined = undefined,
) {
	return {
		vm_uuid: vmUuid,
		name: vmUuid === CVM ? "web" : "worker",
		launch_token_hash: slot === "none" ? null : HASH,
		slot,
		has_staged_hash_change: staged !== undefined,
		staged_launch_token_hash: staged ?? null,
	};
}

function stageCvm(vmUuid: string, kind: string, dryRun: boolean) {
	const status = kind === "staged" ? (dryRun ? "preview" : "staged") : kind;
	return {
		vm_uuid: vmUuid,
		name: vmUuid === CVM ? "web" : "worker",
		status,
		current_compose_hash: "c".repeat(64),
		preview_compose_hash: "d".repeat(64),
		needs_onchain_registration: false,
		error_code: kind === "error" ? "ERR-X" : null,
		error_message: kind === "error" ? "boom" : null,
	};
}

let server: ReturnType<typeof Bun.serve>;
let requests: Recorded[] = [];
let tmpDir: string;
let cvms: StatusCvm[] = [];
/** Stage outcome per CVM, by vm_uuid. */
let stageKinds: Record<string, string> = {};
let failRealStage = false;

beforeAll(async () => {
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			const text = await req.text();
			const body = text ? JSON.parse(text) : undefined;
			requests.push({ method: req.method, path: url.pathname, body });
			if (req.method === "DELETE") return new Response(null, { status: 204 });
			if (req.method === "GET")
				return Response.json({
					active_hash: HASH,
					pending_hash: PENDING,
					cvms,
				});
			if (url.pathname === `${BASE}/stage`) {
				if (failRealStage && !body.dry_run)
					return Response.json({ detail: "stage down" }, { status: 500 });
				return Response.json({
					target_hash: body.target === "none" ? null : PENDING,
					dry_run: body.dry_run,
					cvms: Object.entries(stageKinds).map(([id, kind]) =>
						stageCvm(id, kind, body.dry_run),
					),
				});
			}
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
	cvms = [cvmStatus(CVM, "active")];
	stageKinds = { [CVM]: "staged" };
	failRealStage = false;
	setJsonMode(false);
});

cvms = [cvmStatus(CVM, "active")];
stageKinds = { [CVM]: "staged" };

function makeContext() {
	let stdout = "";
	let failure: unknown;
	const json: Record<string, unknown>[] = [];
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
		success: (data: Record<string, unknown>) => {
			json.push({ success: true, ...data });
		},
		fail: (message: string, details?: Record<string, unknown>) => {
			json.push({ success: false, error: message, details });
		},
		failWithError: (error: unknown) => {
			failure = error;
		},
	} as unknown as CommandContext;
	return { context, stdout: () => stdout, failure: () => failure, json };
}

const calls = () =>
	requests.map((r) => `${r.method} ${r.path.slice(BASE.length - 13)}`);
const stageBodies = () =>
	requests
		.filter((r) => r.path === `${BASE}/stage`)
		.map((r) => r.body as { target: string; dry_run: boolean });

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

	test("set creates the pending token, previews, stages, and prints only the staged result", async () => {
		const { context, stdout, failure } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(failure()).toBeUndefined();
		expect(exitCode).toBe(0);
		expect(requests.slice(0, 3)).toEqual([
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
		expect(stdout()).toContain("Staged drafts (nothing applied)");
		expect(stdout()).not.toContain("Preview (nothing stored)");
		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
		expect(stdout()).toContain(`phala apps launch-token promote ${APP_ID}`);
	});

	test("set shows the preview and stages nothing when no CVM would change", async () => {
		stageKinds = { [CVM]: "skipped" };
		const { context, stdout } = makeContext();
		await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(stageBodies()).toEqual([{ target: "pending", dry_run: true }]);
		expect(stdout()).toContain("Preview (nothing stored)");
		expect(stdout()).not.toContain("Staged drafts");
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

	test("set lists CVMs with an earlier draft and names stale and unknown CVMs", async () => {
		cvms = [
			cvmStatus(CVM, "active", PENDING),
			cvmStatus(CVM2, "stale"),
			cvmStatus("33333333-3333-3333-3333-333333333333", "unknown"),
			cvmStatus("44444444-4444-4444-4444-444444444444", "pending"),
		];
		stageKinds = { [CVM]: "skipped", [CVM2]: "error" };
		const { context, stdout } = makeContext();
		await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
		expect(stdout()).not.toContain(`phala cvms draft apply ${CVM2}`);
		expect(stdout()).toContain("neither token opens");
		expect(stdout()).toContain("compose could not be read");
	});

	test("set exits 1 and keeps the token output when a CVM fails to stage", async () => {
		stageKinds = { [CVM]: "error" };
		const { context, stdout } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(exitCode).toBe(1);
		expect(stdout()).toContain(TOKEN);
		expect(stdout()).toContain("ERR-X boom");
	});

	test("set --json still outputs the token when staging throws", async () => {
		setJsonMode(true);
		failRealStage = true;
		const { context, json } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(exitCode).toBe(1);
		expect(json).toHaveLength(1);
		expect(json[0]).toMatchObject({
			success: false,
			details: { launch_token: TOKEN, launch_token_hash: HASH },
		});
	});

	test("set --json reports a partial staging failure as one failure envelope with the token", async () => {
		setJsonMode(true);
		stageKinds = { [CVM]: "error" };
		const { context, json } = makeContext();
		const exitCode = await appsLaunchTokenSetCommand.run(
			{ appId: APP_ID, noStage: false },
			context,
		);

		expect(exitCode).toBe(1);
		expect(json).toHaveLength(1);
		expect(json[0]).toMatchObject({
			success: false,
			details: { launch_token: TOKEN },
		});
	});

	test("stage defaults to the pending target and applies no draft", async () => {
		const { context, stdout } = makeContext();
		const exitCode = await appsLaunchTokenStageCommand.run(
			{ appId: APP_ID, target: "pending", dryRun: false },
			context,
		);

		expect(exitCode).toBe(0);
		expect(stageBodies()).toEqual([{ target: "pending", dry_run: false }]);
		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
	});

	test("stage --dry-run prints no next steps", async () => {
		const { context, stdout } = makeContext();
		await appsLaunchTokenStageCommand.run(
			{ appId: APP_ID, target: "none", dryRun: true },
			context,
		);

		expect(stageBodies()).toEqual([{ target: "none", dry_run: true }]);
		expect(stdout()).toContain("Preview (nothing stored)");
		expect(stdout()).not.toContain("Next steps");
	});

	test("stage lists a skipped CVM whose draft was staged earlier", async () => {
		cvms = [cvmStatus(CVM, "active", PENDING)];
		stageKinds = { [CVM]: "skipped" };
		const { context, stdout } = makeContext();
		await appsLaunchTokenStageCommand.run(
			{ appId: APP_ID, target: "pending", dryRun: false },
			context,
		);

		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
	});

	test("promote calls its endpoint", async () => {
		const { context } = makeContext();
		expect(
			await appsLaunchTokenPromoteCommand.run({ appId: APP_ID }, context),
		).toBe(0);
		expect(requests.map((r) => [r.method, r.path])).toEqual([
			["POST", `${BASE}/promote`],
		]);
	});

	test("discard sends DELETE when no draft stages the pending hash", async () => {
		const { context } = makeContext();
		expect(
			await appsLaunchTokenDiscardCommand.run({ appId: APP_ID }, context),
		).toBe(0);
		expect(requests.map((r) => [r.method, r.path])).toEqual([
			["GET", BASE],
			["DELETE", `${BASE}/pending`],
		]);
	});

	test("discard refuses while a CVM's draft stages the pending hash", async () => {
		cvms = [cvmStatus(CVM, "active", PENDING)];
		const { context, failure } = makeContext();
		const exitCode = await appsLaunchTokenDiscardCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(exitCode).toBe(1);
		expect(requests.map((r) => r.method)).toEqual(["GET"]);
		const message = String((failure() as Error).message);
		expect(message).toContain(`web (${CVM})`);
		expect(message).toContain(`phala cvms draft discard ${CVM}`);
	});

	test("clear stages the hash removal and exits 1 while a CVM carries a hash", async () => {
		const { context, stdout, failure } = makeContext();
		const exitCode = await appsLaunchTokenClearCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(failure()).toBeUndefined();
		expect(exitCode).toBe(1);
		expect(requests.some((r) => r.method === "DELETE")).toBe(false);
		expect(stageBodies()).toEqual([
			{ target: "none", dry_run: true },
			{ target: "none", dry_run: false },
		]);
		expect(stdout()).toContain("Staged drafts (nothing applied)");
		expect(stdout()).not.toContain("Preview (nothing stored)");
		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
		expect(stdout()).toContain(`phala apps launch-token clear ${APP_ID}`);
	});

	test("clear treats a CVM whose draft sets a hash as a carrier", async () => {
		cvms = [cvmStatus(CVM, "none", PENDING)];
		const { context } = makeContext();
		const exitCode = await appsLaunchTokenClearCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(exitCode).toBe(1);
		expect(requests.some((r) => r.method === "DELETE")).toBe(false);
		expect(stageBodies()).toHaveLength(2);
	});

	test("clear next steps leave out error CVMs and list skipped CVMs that hold a draft", async () => {
		cvms = [cvmStatus(CVM, "active", null), cvmStatus(CVM2, "active")];
		stageKinds = { [CVM]: "skipped", [CVM2]: "error" };
		const { context, stdout } = makeContext();
		await appsLaunchTokenClearCommand.run({ appId: APP_ID }, context);

		expect(stdout()).toContain(`phala cvms draft apply ${CVM} --wait`);
		expect(stdout()).not.toContain(`phala cvms draft apply ${CVM2}`);
	});

	test("clear --json reports the staged-only outcome as a failure envelope", async () => {
		setJsonMode(true);
		const { context, json } = makeContext();
		const exitCode = await appsLaunchTokenClearCommand.run(
			{ appId: APP_ID },
			context,
		);

		expect(exitCode).toBe(1);
		expect(json).toHaveLength(1);
		expect(json[0]).toMatchObject({
			success: false,
			details: { cleared: false },
		});
	});

	test("clear sends DELETE once no CVM carries a hash or a hash draft", async () => {
		cvms = [cvmStatus(CVM, "none")];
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
