import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../../create-client";
import {
  deployAaApp,
  executeAaAppAction,
  getAaAccount,
  getAaOperation,
  quoteAaOperation,
  waitForAaOperation,
} from "../index";

describe("Cloud AA actions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("getAaAccount fetches /aa/account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          account_address: "0x1111111111111111111111111111111111111111",
          account_standard: "Kernel v3.1 (ERC-4337 v0.7)",
          entrypoint_version: "0.7",
          active_validator_type: "ecdsa_v3.1",
          signer_address: "0x2222222222222222222222222222222222222222",
          pq_recovery_commitment: "0x" + "ab".repeat(32),
          key_version: 1,
          status: "active",
          deployed_chains: [8453],
        }),
      ),
    );
    const client = createClient({ baseURL: "https://example.test", apiKey: "test" });
    const account = await getAaAccount(client);
    expect(account.account_address).toBe("0x1111111111111111111111111111111111111111");
    expect(account.deployed_chains).toEqual([8453]);
  });

  it("quoteAaOperation and deployAaApp forward approvalId as X-Phala-Approval", async () => {
    const seenHeaders: Array<string | null> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        seenHeaders.push(new Headers(init?.headers).get("x-phala-approval"));
        if (String(url).endsWith("/aa/quote")) {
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
        return Response.json({
          op_id: "op-123",
          status: "submitted",
          chain_id: 8453,
          account_address: "0x1111111111111111111111111111111111111111",
          action_kind: "deploy_app",
          app_id: null,
          user_op_hash: "0x" + "cd".repeat(32),
          tx_hash: null,
          includes_account_deployment: true,
          estimated_cost_usd: "0.40",
          prepaid_amount_usd: "0.50",
          created_at: "2026-12-10T00:00:00Z",
        });
      }),
    );

    const client = createClient({ baseURL: "https://example.test", apiKey: "test" });
    const quote = await quoteAaOperation(client, {
      kind: "deploy_app",
      chain_id: 8453,
      kms_slug: "base-kms",
      device_id: "0x" + "11".repeat(32),
      compose_hash: "0x" + "22".repeat(32),
    });
    expect(quote.max_cost_usd).toBe("0.50");

    const op = await deployAaApp(client, {
      chain_id: 8453,
      kms_slug: "base-kms",
      device_id: "0x" + "11".repeat(32),
      compose_hash: "0x" + "22".repeat(32),
      approvalId: "appr_123",
    });
    expect(op.op_id).toBe("op-123");
    expect(seenHeaders).toEqual([null, "appr_123"]);
  });

  it("executeAaAppAction posts spec and waitForAaOperation resolves on settled", async () => {
    let polls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).includes("/aa/apps/")) {
          return Response.json({
            op_id: "op-456",
            status: "submitted",
            chain_id: 8453,
            account_address: "0x1111111111111111111111111111111111111111",
            action_kind: "add_compose_hash",
            app_id: "0x3333333333333333333333333333333333333333",
            includes_account_deployment: false,
            estimated_cost_usd: "0.10",
            prepaid_amount_usd: "0.13",
            created_at: "2026-12-10T00:00:00Z",
          });
        }
        polls += 1;
        return Response.json({
          op_id: "op-456",
          status: polls >= 2 ? "settled" : "submitted",
          chain_id: 8453,
          account_address: "0x1111111111111111111111111111111111111111",
          action_kind: "add_compose_hash",
          app_id: "0x3333333333333333333333333333333333333333",
          tx_hash: polls >= 2 ? "0x" + "ee".repeat(32) : null,
          includes_account_deployment: false,
          estimated_cost_usd: "0.10",
          prepaid_amount_usd: "0.13",
          onchain_reverted: false,
          created_at: "2026-12-10T00:00:00Z",
        });
      }),
    );

    const client = createClient({ baseURL: "https://example.test", apiKey: "test" });
    const submitted = await executeAaAppAction(client, {
      app_id: "0x3333333333333333333333333333333333333333",
      spec: { action: "add_compose_hash", compose_hash: "0x" + "44".repeat(32) },
    });
    expect(submitted.status).toBe("submitted");

    const current = await getAaOperation(client, { op_id: "op-456" });
    expect(current.status).toBe("submitted");

    const settled = await waitForAaOperation(client, {
      op_id: "op-456",
      pollIntervalMs: 1,
      timeoutMs: 5000,
    });
    expect(settled.status).toBe("settled");
    expect(settled.tx_hash).toBe("0x" + "ee".repeat(32));
  });
});
