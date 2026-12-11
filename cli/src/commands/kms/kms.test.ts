import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kmsInfoCommandMeta } from "./info/command";
import { kmsListCommandMeta } from "./list/command";
import { RequestScopes } from "@/src/test-utils/request-scopes";

const dir = mkdtempSync(join(tmpdir(), "phala-kms-test-"));
const scopes = new RequestScopes<(request: Request, url: URL) => Response>();

const server = Bun.serve({
	port: 0,
	fetch(request) {
		const url = new URL(request.url);
		const handler = scopes.take(url);
		return handler(request, url);
	},
});

afterAll(() => {
	server.stop(true);
	rmSync(dir, { recursive: true, force: true });
});

async function runCli(
	handler: (request: Request, url: URL) => Response,
	...args: string[]
) {
	const prefix = scopes.add(handler);
	const child = Bun.spawn([process.execPath, "cli/src/index.ts", ...args], {
		cwd: join(import.meta.dir, "../../../.."),
		env: {
			...process.env,
			PHALA_CLOUD_API_KEY: "test-key",
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}${prefix}/api/v1`,
			PHALA_CLOUD_REQUESTS_PER_MINUTE: "60000",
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
	return { code, stdout, stderr };
}

describe("phala kms commands", () => {
	test("phala kms info ships as stable", () => {
		expect(kmsInfoCommandMeta.stability).toBe("stable");
	});

	test("phala kms list ships as stable", () => {
		expect(kmsListCommandMeta.stability).toBe("stable");
	});

	describe("phala kms list", () => {
		const eth = "0x1111111111111111111111111111111111111111";
		const base = "0x2222222222222222222222222222222222222222";
		const legacy = "0x3333333333333333333333333333333333333333";
		const pages = [
			{
				items: [
					{
						id: "kc_eth",
						slug: "eth",
						label: "Ethereum",
						contract_address: eth,
						chain_id: 1,
						k256_pubkey: "02aa",
						ca_pubkey: "04bb",
						node_count: 3,
						block_tag: "finalized",
						finality_eta_seconds: 780,
					},
					{
						id: "kc_fast_eth",
						slug: "fast-eth",
						label: "Ethereum (Fast Finality)",
						contract_address: eth,
						chain_id: 1,
						k256_pubkey: "02aa",
						ca_pubkey: "04bb",
						node_count: 2,
						block_tag: "latest",
						finality_eta_seconds: 0,
					},
				],
				total: 4,
				page: 1,
				page_size: 2,
				pages: 2,
			},
			{
				items: [
					{
						id: "kc_phala",
						slug: "phala",
						label: "Phala KMS",
						contract_address: "phala",
						chain_id: 0,
						k256_pubkey: "02aa",
						ca_pubkey: "04bb",
						node_count: 5,
						block_tag: null,
					},
					{
						id: "kc_base",
						slug: "base",
						label: null,
						contract_address: base,
						chain_id: 8453,
						k256_pubkey: "02aa",
						ca_pubkey: "04bb",
						node_count: 1,
					},
				],
				total: 4,
				page: 2,
				page_size: 2,
				pages: 2,
			},
		];

		function pagedHandler(requested: string[]) {
			return (_request: Request, url: URL) => {
				requested.push(url.searchParams.get("page") ?? "");
				const page = Number(url.searchParams.get("page") ?? "1");
				return Response.json(pages[page - 1]);
			};
		}

		test("fetches every page and renders a sorted FINALITY table", async () => {
			const requested: string[] = [];
			const result = await runCli(pagedHandler(requested), "kms", "list");
			expect(result.code, result.stderr).toBe(0);
			expect(requested).toEqual(["1", "2"]);
			const rows = result.stdout
				.trim()
				.split("\n")
				.map((line) => line.trim().split(/\s{2,}/));
			expect(rows).toEqual([
				[
					"SLUG",
					"LABEL",
					"CHAIN",
					"CONTRACT_ADDRESS",
					"FINALITY",
					"NODES",
					"POLICY_CHAIN",
					"POLICY_CONTRACT_ADDRESS",
				],
				["phala", "Phala KMS", "phala", "phala", "-", "5", "-", "-"],
				["base", "-", "base", base, "-", "1", "-", "-"],
				["eth", "Ethereum", "ethereum", eth, "finalized (~13m)", "3", "-", "-"],
				[
					"fast-eth",
					"Ethereum (Fast Finality)",
					"ethereum",
					eth,
					"latest (~0s)",
					"2",
					"-",
					"-",
				],
			]);
		});

		test("--json contains the items of all pages in backend order", async () => {
			const requested: string[] = [];
			const result = await runCli(
				pagedHandler(requested),
				"kms",
				"list",
				"--json",
			);
			expect(result.code, result.stderr).toBe(0);
			const data = JSON.parse(result.stdout);
			expect(data.items.map((c: { slug: string }) => c.slug)).toEqual([
				"eth",
				"fast-eth",
				"phala",
				"base",
			]);
			expect(data.total).toBe(4);
			expect(data.pages).toBe(1);
		});

		test("keeps a contract without a slug listed with '-'", async () => {
			const result = await runCli(
				() =>
					Response.json({
						items: [
							{
								id: "kc_legacy",
								slug: null,
								label: null,
								contract_address: legacy,
								chain_id: 1,
								k256_pubkey: null,
								ca_pubkey: null,
								node_count: 0,
							},
						],
						total: 1,
						page: 1,
						page_size: 100,
						pages: 1,
					}),
				"kms",
				"list",
			);
			expect(result.code, result.stderr).toBe(0);
			expect(result.stdout).toContain(legacy);
			expect(result.stdout.split("\n")[1]?.trim().startsWith("-")).toBe(true);
		});
	});

	test("phala kms info <slug> fetches and renders contract details", async () => {
		let requestedPath = "";
		let apiVersion = "";
		const result = await runCli(
			(request, url) => {
				requestedPath = url.pathname;
				apiVersion = request.headers.get("X-Phala-Version") ?? "";
				return Response.json({
					id: "kc_fast_eth",
					slug: "fast-eth",
					label: "Ethereum (Fast Finality)",
					contract_address: "0x1111111111111111111111111111111111111111",
					chain_id: 1,
					k256_pubkey: "02aabbcc",
					ca_pubkey: "04ddeeff",
					node_count: 2,
					block_tag: "latest",
					finality_eta_seconds: 0,
				});
			},
			"kms",
			"info",
			"fast-eth",
		);
		expect(result.code, result.stderr).toBe(0);
		expect(requestedPath).toEndWith("/kms/fast-eth");
		expect(apiVersion).toBe("2026-06-23");
		expect(result.stdout).toContain("Slug            fast-eth");
		expect(result.stdout).toContain("Label           Ethereum (Fast Finality)");
		expect(result.stdout).toContain("Block tag       latest");
		expect(result.stdout).toContain("Finality ETA    0s");
	});

	test("phala kms ethereum prints Slug and Label for each contract", async () => {
		const result = await runCli(
			() =>
				Response.json({
					chain_name: "Ethereum",
					chain_id: 1,
					contracts: [
						{
							slug: "fast-eth",
							label: "Ethereum (Fast Finality)",
							contract_address: "0x1111111111111111111111111111111111111111",
							chain_id: 1,
							chain_name: "Ethereum",
							k256_pubkey: "02aa",
							ca_pubkey: "04bb",
							devices: [],
							os_images: [],
						},
					],
				}),
			"kms",
			"ethereum",
		);
		expect(result.code, result.stderr).toBe(0);
		expect(result.stdout).toContain("Slug         fast-eth");
		expect(result.stdout).toContain("Label        Ethereum (Fast Finality)");
	});

	test("phala kms phala prints policy_chain_id and policy_contract_address when present", async () => {
		const result = await runCli(
			() =>
				Response.json({
					id: "kc_phala",
					slug: "phala",
					label: "Phala KMS",
					contract_address: "phala",
					chain_id: 0,
					k256_pubkey: "02aa",
					ca_pubkey: "04bb",
					node_count: 1,
					policy_chain_id: 8453,
					policy_contract_address: "0x2222222222222222222222222222222222222222",
				}),
			"kms",
			"phala",
		);
		expect(result.code, result.stderr).toBe(0);
		expect(result.stdout).toContain("Slug         phala");
		expect(result.stdout).toContain("Policy chain 8453");
		expect(result.stdout).toContain(
			"Policy       0x2222222222222222222222222222222222222222",
		);
		expect(result.stdout).toContain(
			"https://basescan.org/address/0x2222222222222222222222222222222222222222",
		);
	});
});
