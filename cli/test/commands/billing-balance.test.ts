import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const snapshot = {
	balance: "2.379184",
	balance_status: "available",
	balance_mode: "one_balance",
	currency: "USD",
	workspace_balance: "0.000000",
	granted_balance: "2.000000",
	billing_mode: "prepaid",
	outstanding_debt: "0.000000",
	unbilled_amount: null,
	tier: "LEVEL_2",
	is_stale: false,
	read_at: "2026-01-01T00:00:00.123456+00:00",
};
const legacy = {
	balance: "3.379184",
	granted_balance: "0",
	is_post_paid: false,
	outstanding_amount: "1",
	tier: "LEVEL_1",
};
const command = ["billing", "balance"];
const futureVersion = "2028-02-29";
const snapshotCommand = [...command, "--api-version", futureVersion];
const dir = mkdtempSync(join(tmpdir(), "phala-billing-balance-"));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function run(
	args: string[],
	{
		body = snapshot,
		status = 200,
		auth = "key",
	}: {
		body?: object;
		status?: number;
		auth?: "key" | "oidc" | "none";
	} = {},
) {
	const requests: Headers[] = [];
	using server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			requests.push(request.headers);
			if (
				request.method !== "GET" ||
				new URL(request.url).pathname !== "/api/v1/billing/balance"
			) {
				return new Response("Unexpected request", { status: 500 });
			}
			return Response.json(body, { status });
		},
	});
	const child = Bun.spawn([process.execPath, "src/index.ts", ...args], {
		cwd: join(import.meta.dir, "../.."),
		env: {
			...process.env,
			PHALA_CLOUD_API_KEY: auth === "key" ? "test-key" : "",
			PHALA_OIDC_TOKEN: auth === "oidc" ? "test-token" : "",
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
			PHALA_DISABLE_UPDATE_CHECK: "1",
			PHALA_CLOUD_DIR: dir,
		},
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const [code, stdout, stderr] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	return { code, stdout, stderr, requests };
}

function success(result: Awaited<ReturnType<typeof run>>) {
	expect({ code: result.code, stderr: result.stderr }).toEqual({
		code: 0,
		stderr: "",
	});
	expect(result.requests).toHaveLength(1);
	return result.stdout.trim();
}

test("defaults to the balance snapshot, not the identity preview", async () => {
	const result = await run([...command, "--json"]);
	expect(JSON.parse(success(result))).toEqual({ success: true, ...snapshot });
	expect(result.requests[0].get("X-Phala-Version")).toBe("2026-12-25");
	expect(result.requests[0].get("X-API-Key")).toBe("test-key");
	expect(success(await run(command))).toBe("Balance: 2.379184 USD");
});

test("preserves ledger fields on an explicit legacy pin", async () => {
	const args = [...command, "--api-version", "2026-11-11"];
	const result = await run([...args, "--json"], { body: legacy });
	expect(JSON.parse(success(result))).toEqual({ success: true, ...legacy });
	expect(result.requests[0].get("X-Phala-Version")).toBe("2026-11-11");
	expect(success(await run(args, { body: legacy }))).toBe(
		"Workspace ledger balance: 3.379184 USD",
	);
});

test.each([
	[[], "2026-12-25"],
	[["--api-version", "2026-12-25"], "2026-12-25"],
	[["--api-version", "2027-01-25"], "2027-01-25"],
	[["--api-version", "2026-11-11"], "2026-11-11"],
	[["--api-version", "2027-01-25", "-H", "X-Phala-Version: 2026-11-11"], "2026-11-11"],
] as const)("phala api forwards %j as version %s", async (flags, version) => {
	const body = version === "2026-11-11" ? legacy : snapshot;
	const result = await run(["api", "/billing/balance", ...flags], { body });
	expect(JSON.parse(success(result))).toEqual(body);
	expect(result.requests[0].get("X-Phala-Version")).toBe(version);
});

test("forwards a leading version flag and authenticates with OIDC alone", async () => {
	const body = {
		...snapshot,
		balance: "5.123456",
		balance_mode: "standard",
		workspace_balance: "5.123456",
		billing_mode: "post_paid",
		outstanding_debt: null,
		unbilled_amount: "0.150000",
		tier: "NEW_TIER",
		extra_field: "preserved",
	};
	const result = await run(
		["--api-version", "2027-01-25", ...command, "--json"],
		{ body, auth: "oidc" },
	);
	expect(JSON.parse(success(result))).toEqual({ success: true, ...body });
	const [headers] = result.requests;
	expect(headers.get("X-Phala-Version")).toBe("2027-01-25");
	expect(headers.get("Authorization")).toBe("Bearer test-token");
	expect(headers.has("X-API-Key")).toBe(false);
});

test.each([
	["2.379184", false, "Balance: 2.379184 USD"],
	["0", false, "Balance: 0 USD"],
	["0.000000", false, "Balance: 0.000000 USD"],
	["-0.000078", false, "Balance: -0.000078 USD"],
	["2.379184", true, "Balance: 2.379184 USD (stale)"],
] as const)(
	"renders the snapshot amount %s (is_stale: %s)",
	async (balance, is_stale, expected) => {
		const result = await run(snapshotCommand, {
			body: { ...snapshot, balance, is_stale },
		});
		expect(success(result)).toBe(expected);
		expect(result.requests[0].get("X-Phala-Version")).toBe(futureVersion);
	},
);

test("reports unavailable without substituting the workspace ledger or zero", async () => {
	const body = {
		...snapshot,
		balance: null,
		balance_status: "unavailable",
		workspace_balance: "5.000000",
	};
	const json = await run([...snapshotCommand, "--json"], { body });
	expect(JSON.parse(success(json))).toEqual({ success: true, ...body });
	expect(success(await run(snapshotCommand, { body }))).toBe(
		"Balance: unavailable",
	);
});

test("does not report a ledger amount as the default balance", async () => {
	const result = await run([...command, "--json"], { body: legacy });
	expect(result.code).toBe(1);
	expect(JSON.parse(result.stdout).success).toBe(false);
	expect(result.requests[0].get("X-Phala-Version")).toBe("2026-12-25");
});

test("rejects missing credentials before sending a request", async () => {
	const result = await run(command, { auth: "none" });
	expect(result.code).toBe(1);
	expect(result.stderr).toContain("Not authenticated");
	expect(result.requests).toHaveLength(0);
});

test("reports HTTP 403 rather than treating the response as a balance", async () => {
	const result = await run([...command, "--json"], {
		status: 403,
		body: { detail: "Missing usage:read" },
	});
	expect(result.code).toBe(1);
	expect(result.requests).toHaveLength(1);
	expect(JSON.parse(result.stdout)).toMatchObject({
		success: false,
		http_status: 403,
		operation: "Billing balance",
		error: "Missing usage:read",
	});
});

test.each(["2027-02-29", "2028-2-29", "0000-01-01"])(
	"rejects invalid API version %s before sending a request",
	async (version) => {
		const result = await run([...command, "--api-version", version]);
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("YYYY-MM-DD");
		expect(result.requests).toHaveLength(0);
	},
);

test("keeps the supported version list for other commands", async () => {
	const result = await run(["status", "--api-version", futureVersion]);
	expect(result.code).toBe(1);
	expect(result.stderr).toContain("Supported versions:");
	expect(result.requests).toHaveLength(0);
});
