import { afterEach, expect, it, vi } from "vitest";
import { createClient, getBillingBalance, safeGetBillingBalance } from "../index";

const snapshot = {
  balance: "2.379184", balance_status: "available", balance_mode: "one_balance",
  currency: "USD", workspace_balance: "3.379184", granted_balance: "0.000000",
  billing_mode: "prepaid_auto_topup", outstanding_debt: "1.000000", unbilled_amount: null,
  tier: "LEVEL_1", is_stale: true, read_at: "2026-01-01T00:00:00Z",
};
afterEach(() => vi.unstubAllGlobals());

it("keeps the client pin and exact legacy ledger fields", async () => {
  const legacy = { balance: "3.379184", granted_balance: "0", is_post_paid: false,
    outstanding_amount: "1.000000", tier: "LEVEL_1" };
  const fetch = vi.fn().mockResolvedValue(Response.json(legacy));
  vi.stubGlobal("fetch", fetch);
  const client = createClient({ version: "2026-01-21" });
  expect(await client.getBillingBalance()).toEqual(legacy);
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toMatch(/\/billing\/balance$/);
  expect(new Headers(init.headers).get("X-Phala-Version")).toBe("2026-01-21");
});

it("preserves nullable balances and rejects missing snapshot fields", async () => {
  const unavailable = { ...snapshot, balance: null, balance_status: "unavailable", is_stale: false };
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(Response.json(unavailable))
    .mockResolvedValueOnce(Response.json({ ...snapshot, unbilled_amount: undefined }))
    .mockResolvedValueOnce(Response.json({ detail: "usage:read required" }, { status: 403 })));
  const client = createClient();
  expect(await getBillingBalance(client)).toEqual(snapshot);
  expect(await client.safeGetBillingBalance()).toMatchObject({ success: true, data: unavailable });
  expect((await safeGetBillingBalance(client)).success).toBe(false);
  expect(await client.safeGetBillingBalance()).toMatchObject({ success: false, error: { status: 403 } });
});
