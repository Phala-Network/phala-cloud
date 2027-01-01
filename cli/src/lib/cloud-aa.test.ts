import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

// Other test files replace @phala/cloud with mock.module, and bun keeps those
// registrations process-wide. Load a fresh real instance and register it here
// so a partial stub from another file never reaches these tests.
const realCloud: typeof import("@phala/cloud") = await import(
	`${require.resolve("@phala/cloud")}?real`
);
mock.module("@phala/cloud", () => ({ ...realCloud }));
const { ResourceError, createClient } = realCloud;

const {
	assertNoConflictingSigningFlags,
	assertWithinMaxGasUsd,
	deployAppViaCloudAa,
	executeAppActionViaCloudAa,
}: typeof import("./cloud-aa") = await import("./cloud-aa");

let savedFetch: typeof fetch;

function setMockFetch(
	impl: (url: string | URL | Request, init?: RequestInit) => Promise<Response>,
) {
	globalThis.fetch = impl as typeof fetch;
}

describe("cloud-aa CLI helpers", () => {
	beforeEach(() => {
		savedFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = savedFetch;
	});

	test("assertNoConflictingSigningFlags rejects --use-cloud-aa + --private-key", () => {
		expect(() =>
			assertNoConflictingSigningFlags({
				useCloudAa: true,
				privateKey: "0xabc",
			}),
		).toThrow("Cannot use --use-cloud-aa together with --private-key");
	});

	test("assertWithinMaxGasUsd rejects quotes exceeding --max-gas-usd", () => {
		expect(() =>
			assertWithinMaxGasUsd(
				{ estimated_cost_usd: "0.40", max_cost_usd: "0.55" },
				0.5,
			),
		).toThrow("exceeds --max-gas-usd ($0.50 USD)");
	});

	test("deployAppViaCloudAa quotes, handles 428 approval retry, and waits for settlement", async () => {
		setMockFetch(async (url, init) => {
			const target = String(url);
			if (target.endsWith("/aa/quote")) {
				return Response.json({
					chain_id: 8453,
					account_address: "0x1111111111111111111111111111111111111111",
					needs_account_deployment: true,
					estimated_gas: 180000,
					eth_usd_rate: "3000.00",
					markup_bps: 0,
					flat_fee_usd: "0",
					deployment_cost_usd: "0.25",
					estimated_cost_usd: "0.40",
					max_cost_usd: "0.50",
				});
			}
			if (target.endsWith("/aa/deploy-app")) {
				const approvalHeader = new Headers(init?.headers).get(
					"x-phala-approval",
				);
				if (!approvalHeader) {
					return Response.json(
						{
							error_code: "ERR-06-019",
							message: "Approval required",
							details: [
								{ field: "approval_id", value: "appr_cli_1" },
								{
									field: "approval_url",
									value: "https://cloud.phala.com/approvals/appr_cli_1",
								},
								{
									field: "poll_url",
									value: "/approvals/appr_cli_1/status",
								},
								{ field: "expires_at", value: "2026-12-10T01:00:00Z" },
							],
						},
						{ status: 428 },
					);
				}
				return Response.json({
					op_id: "op-cli-1",
					status: "submitted",
					chain_id: 8453,
					account_address: "0x1111111111111111111111111111111111111111",
					action_kind: "deploy_app",
					includes_account_deployment: true,
					estimated_cost_usd: "0.40",
					prepaid_amount_usd: "0.50",
					created_at: "2026-12-10T00:00:00Z",
				});
			}
			if (target.endsWith("/approvals/appr_cli_1/status")) {
				return Response.json({
					id: "appr_cli_1",
					status: "approved",
					expires_at: "2026-12-10T01:00:00Z",
				});
			}
			if (target.endsWith("/aa/ops/op-cli-1")) {
				return Response.json({
					op_id: "op-cli-1",
					status: "settled",
					chain_id: 8453,
					account_address: "0x1111111111111111111111111111111111111111",
					action_kind: "deploy_app",
					app_id: "0x2222222222222222222222222222222222222222",
					tx_hash: "0x" + "aa".repeat(32),
					includes_account_deployment: true,
					estimated_cost_usd: "0.40",
					prepaid_amount_usd: "0.50",
					onchain_reverted: false,
					created_at: "2026-12-10T00:00:00Z",
				});
			}
			throw new Error(`Unexpected URL: ${target}`);
		});
		void ResourceError;

		const client = createClient({
			baseURL: "https://example.test",
			apiKey: "test",
		});
		const stderrChunks: string[] = [];
		const fakeStderr = {
			write: (chunk: string) => {
				stderrChunks.push(chunk);
				return true;
			},
		} as unknown as NodeJS.WriteStream;

		const result = await deployAppViaCloudAa(client, {
			chainId: 8453,
			kmsSlug: "base-kms",
			deviceId: "0x" + "11".repeat(32),
			composeHash: "0x" + "22".repeat(32),
			maxGasUsd: 1.0,
			stderr: fakeStderr,
		});

		expect(result.opId).toBe("op-cli-1");
		expect(result.appId).toBe("0x2222222222222222222222222222222222222222");
		expect(result.transactionHash).toBe("0x" + "aa".repeat(32));
		expect(stderrChunks.join("")).toContain(
			"https://cloud.phala.com/approvals/appr_cli_1",
		);
	});

	test("executeAppActionViaCloudAa executes app action and returns tx_hash", async () => {
		setMockFetch(async (url) => {
			const target = String(url);
			if (target.endsWith("/aa/quote")) {
				return Response.json({
					chain_id: 8453,
					account_address: "0x1111111111111111111111111111111111111111",
					needs_account_deployment: false,
					estimated_gas: 90000,
					eth_usd_rate: "3000.00",
					markup_bps: 0,
					flat_fee_usd: "0",
					deployment_cost_usd: "0",
					estimated_cost_usd: "0.10",
					max_cost_usd: "0.13",
				});
			}
			if (target.includes("/aa/apps/")) {
				return Response.json({
					op_id: "op-cli-2",
					status: "submitted",
					chain_id: 8453,
					account_address: "0x1111111111111111111111111111111111111111",
					action_kind: "add_compose_hash",
					app_id: "0x2222222222222222222222222222222222222222",
					includes_account_deployment: false,
					estimated_cost_usd: "0.10",
					prepaid_amount_usd: "0.13",
					created_at: "2026-12-10T00:00:00Z",
				});
			}
			return Response.json({
				op_id: "op-cli-2",
				status: "settled",
				chain_id: 8453,
				account_address: "0x1111111111111111111111111111111111111111",
				action_kind: "add_compose_hash",
				app_id: "0x2222222222222222222222222222222222222222",
				tx_hash: "0x" + "bb".repeat(32),
				includes_account_deployment: false,
				estimated_cost_usd: "0.10",
				prepaid_amount_usd: "0.13",
				onchain_reverted: false,
				created_at: "2026-12-10T00:00:00Z",
			});
		});

		const client = createClient({
			baseURL: "https://example.test",
			apiKey: "test",
		});
		const outcome = await executeAppActionViaCloudAa(client, {
			appId: "0x2222222222222222222222222222222222222222",
			spec: {
				action: "add_compose_hash",
				compose_hash: "0x" + "33".repeat(32),
			},
			maxGasUsd: 0.5,
		});
		expect(outcome.opId).toBe("op-cli-2");
		expect(outcome.transactionHash).toBe("0x" + "bb".repeat(32));
	});
});
