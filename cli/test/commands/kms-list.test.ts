import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const policyAddress = "0x1234567890abcdef1234567890abcdef12345678";
const contract = {
	id: "kc_abc",
	slug: "phala",
	label: "Phala KMS",
	contract_address: "phala",
	chain_id: 0,
	policy_chain_id: 8453,
	policy_contract_address: policyAddress,
	k256_pubkey: null,
	ca_pubkey: null,
	node_count: 16,
};
const result = {
	items: [contract],
	total: 1,
	page: 1,
	page_size: 100,
	pages: 1,
};
const dir = mkdtempSync(join(tmpdir(), "phala-kms-list-"));
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		if (new URL(request.url).pathname === "/api/v1/kms") {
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
		[process.execPath, "src/index.ts", "kms", "list", ...args],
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

test("shows the full policy address separately from the Cloud identity", async () => {
	const [header, row] = (await run()).trim().split("\n");
	expect(header).toContain("CHAIN");
	expect(header).toContain("POLICY_CHAIN");
	expect(header).toContain("POLICY_CONTRACT_ADDRESS");
	expect(row.split(/\s{2,}/)).toEqual([
		"phala",
		"Phala KMS",
		"phala",
		"phala",
		"-",
		"16",
		"base",
		policyAddress,
	]);
});

test("keeps the identity and policy fields in JSON output", async () => {
	// The command follows every page, so it reports the merged page, not the
	// page size it asked the backend for.
	expect(JSON.parse(await run("--json"))).toEqual({
		...result,
		page: 1,
		page_size: result.items.length,
		pages: 1,
		success: true,
	});
});
