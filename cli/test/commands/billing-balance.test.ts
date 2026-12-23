import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const snapshot = {
	balance: null,
	balance_status: "unavailable",
	balance_mode: "one_balance",
	currency: "USD",
	workspace_balance: "3.379184",
	granted_balance: "0",
	billing_mode: "post_paid",
	outstanding_debt: null,
	unbilled_amount: "1",
	tier: "ENTERPRISE",
	is_stale: false,
	read_at: "2026-01-01T00:00:00Z",
};
const legacy = {
	balance: "3.379184",
	granted_balance: "0",
	is_post_paid: false,
	outstanding_amount: "1",
	tier: "LEVEL_1",
};
let result: typeof snapshot | typeof legacy = snapshot;
const dir = mkdtempSync(join(tmpdir(), "phala-billing-balance-"));
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		if (new URL(request.url).pathname === "/api/v1/billing/balance") {
			return Response.json(result);
		}
		return new Response("Unexpected request", { status: 500 });
	},
});

afterAll(() => {
	server.stop(true);
	rmSync(dir, { recursive: true, force: true });
});

async function run(...args: string[]): Promise<string> {
	const child = Bun.spawn(
		[process.execPath, "src/index.ts", "billing", "balance", ...args],
		{
			cwd: join(import.meta.dir, "../.."),
			env: {
				...process.env,
				PHALA_CLOUD_API_KEY: "test-key",
				PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
				PHALA_DISABLE_UPDATE_CHECK: "1",
				PHALA_CLOUD_DIR: dir,
			},
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [code, stdout, stderr] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
	]);
	expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
	return stdout;
}

test("reports unavailable without substituting the workspace ledger or zero", async () => {
	result = snapshot;
	expect(JSON.parse(await run("--json"))).toEqual({
		success: true,
		...snapshot,
	});
	expect((await run()).trim()).toBe("Balance: unavailable");
});

test("preserves a legacy ledger without inferring snapshot fields", async () => {
	result = legacy;
	expect(JSON.parse(await run("--json"))).toEqual({ success: true, ...legacy });
	expect((await run()).trim()).toBe("Workspace ledger balance: 3.379184 USD");
});
