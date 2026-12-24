import { createServer } from "node:http";
import { expect, expectTypeOf, it, onTestFinished } from "vitest";
import { z } from "zod";
import {
  AuthError,
  type BillingBalance,
  type BillingBalanceSnapshot,
  type LegacyBillingBalance,
  createClient,
  getBillingBalance,
  ApiVersionDateSchema,
  safeGetBillingBalance,
} from "../index";

const version = "2028-02-29";
const legacy = {
  balance: "3.379184",
  granted_balance: "0",
  is_post_paid: false,
  outstanding_amount: "1.000000",
  tier: "NEW_TIER",
  extra: "legacy",
};
const snapshot = {
  balance: "-0.000078",
  balance_status: "available",
  balance_mode: "one_balance",
  currency: "USD",
  workspace_balance: "0.999922",
  granted_balance: "0.000000",
  billing_mode: "prepaid_auto_topup",
  outstanding_debt: "1.000000",
  unbilled_amount: null,
  tier: "NEW_TIER",
  is_stale: true,
  read_at: "2026-01-01T00:00:00.123456+00:00",
  extra: { source: "snapshot" },
};

async function serveBalance(body: unknown, status = 200) {
  const versions: (string | string[] | undefined)[] = [];
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/billing/balance") {
      response.writeHead(404).end();
      return;
    }
    versions.push(request.headers["x-phala-version"]);
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  return { baseURL: `http://127.0.0.1:${address.port}`, versions };
}

it("sends the balance pin by default and supports both explicit release dates", async () => {
  const { baseURL, versions } = await serveBalance(snapshot);
  const client = createClient({ baseURL });
  expectTypeOf(client.config.version).toEqualTypeOf<"2026-12-25">();
  const data = await client.getBillingBalance();
  expectTypeOf(data).toEqualTypeOf<BillingBalanceSnapshot>();
  expect(data).toStrictEqual(snapshot);
  const preview = client.withVersion("2027-01-25");
  const result = await safeGetBillingBalance(preview);
  if (!result.success) throw result.error;
  expectTypeOf(result.data).toEqualTypeOf<BillingBalanceSnapshot>();
  expect(result.data).toStrictEqual(snapshot);
  const overridden = await client.withVersion("2026-11-11").getBillingBalance({ version: "2026-12-25" });
  expectTypeOf(overridden).toEqualTypeOf<BillingBalanceSnapshot>();
  expect(overridden).toStrictEqual(snapshot);
  expect(versions).toEqual(["2026-12-25", "2027-01-25", "2026-12-25"]);
});

it("keeps legacy pins and preserves additive ledger fields", async () => {
  const { baseURL, versions } = await serveBalance(legacy);
  const client = createClient({ baseURL });
  const data = await getBillingBalance(client, { version: "2026-11-11" });
  expectTypeOf(data).toEqualTypeOf<LegacyBillingBalance>();
  expect(data).toStrictEqual(legacy);
  const older = client.withVersion("2026-01-21");
  expect(await getBillingBalance(older)).toStrictEqual(legacy);
  expect(versions).toEqual(["2026-11-11", "2026-01-21"]);
});

it("rejects a ledger read on the default and both snapshot releases", async () => {
  const { baseURL, versions } = await serveBalance(legacy);
  const client = createClient({ baseURL });
  await expect(client.getBillingBalance()).rejects.toBeInstanceOf(z.ZodError);
  for (const version of ["2026-12-25", "2027-01-25"] as const) {
    const result = await client.withVersion("2026-11-11").safeGetBillingBalance({ version });
    expect(result.success).toBe(false);
    expect(result.error).toBeInstanceOf(z.ZodError);
  }
  expect(versions).toEqual(["2026-12-25", "2026-12-25", "2027-01-25"]);
});

it("accepts a legacy response for an unlisted date without changing the client pin", async () => {
  const { baseURL, versions } = await serveBalance(legacy);
  const client = createClient({ baseURL, version: "2027-01-25" });
  const data = await getBillingBalance(client, { version: "2099-01-01" });
  expectTypeOf(data).toEqualTypeOf<BillingBalance>();
  expect(data).toStrictEqual(legacy);
  await expect(client.getBillingBalance()).rejects.toBeInstanceOf(z.ZodError);
  expect(versions).toEqual(["2099-01-01", "2027-01-25"]);
});

it("sends a future date for one call without changing the client pin", async () => {
  const { baseURL, versions } = await serveBalance(snapshot);
  const client = createClient({ baseURL });
  expect(ApiVersionDateSchema.safeParse(version).success).toBe(true);
  const data = await client.getBillingBalance({ version });
  expectTypeOf(data).toEqualTypeOf<BillingBalance>();
  expect(data).toStrictEqual(snapshot);
  expect(await safeGetBillingBalance(client, { version })).toMatchObject({
    success: true,
    data: snapshot,
  });
  await client.getBillingBalance();
  expect(versions).toEqual([version, version, "2026-12-25"]);
});

it.each(["", "2027-02-29", "2028-2-01", "2028-04-31", "0000-01-01", "2028-02-29T00:00:00Z"])(
  "rejects invalid version %j before making a request",
  async (version) => {
    const { baseURL, versions } = await serveBalance(snapshot);
    const client = createClient({ baseURL });
    expect(ApiVersionDateSchema.safeParse(version).success).toBe(false);
    await expect(getBillingBalance(client, { version })).rejects.toBeInstanceOf(z.ZodError);
    const result = await client.safeGetBillingBalance({ version });
    expect(result.error).toBeInstanceOf(z.ZodError);
    expect(versions).toEqual([]);
  },
);

it("preserves custom schema inference and raw responses with a version override", async () => {
  const { baseURL, versions } = await serveBalance(snapshot);
  const client = createClient({ baseURL });
  const schema = z.object({ balance: z.string() });
  const data = await getBillingBalance(client, { version, schema });
  expectTypeOf(data).toEqualTypeOf<{ balance: string }>();
  expect(data).toStrictEqual({ balance: snapshot.balance });
  const raw = await client.safeGetBillingBalance({ version, schema: false });
  expectTypeOf(raw.data).toBeUnknown();
  expect(raw).toStrictEqual({ success: true, data: snapshot });
  expect(versions).toEqual([version, version]);
});

it("preserves unavailable balances as null", async () => {
  const unavailable = { ...snapshot, balance: null, balance_status: "unavailable", is_stale: false };
  const { baseURL } = await serveBalance(unavailable);
  const result = await createClient({ baseURL }).safeGetBillingBalance({ version });
  expect(result).toStrictEqual({ success: true, data: unavailable });
});

it.each([
  ["balance", 2.37],
  ["is_stale", "true"],
  ["unbilled_amount", undefined],
] as const)("reports a validation error for invalid or missing %s", async (field, value) => {
  const { baseURL } = await serveBalance({ ...snapshot, [field]: value });
  const result = await safeGetBillingBalance(createClient({ baseURL }), { version });
  expect(result.success).toBe(false);
  expect(result.error).toBeInstanceOf(z.ZodError);
  if (!(result.error instanceof z.ZodError)) throw new Error("Expected a validation error");
  const issue = result.error.issues[0];
  expect(issue?.code).toBe("invalid_union");
  if (issue?.code === "invalid_union") {
    expect(issue.errors[0]).toMatchObject([{ code: "invalid_type", path: [field] }]);
  }
});

it("reports HTTP 403 as an authorization error rather than a validation error", async () => {
  const { baseURL, versions } = await serveBalance({ detail: "usage:read required" }, 403);
  const result = await createClient({ baseURL }).safeGetBillingBalance({ version });
  expect(result.success).toBe(false);
  expect(result.error).toBeInstanceOf(AuthError);
  expect(result.error).toMatchObject({ status: 403, detail: "usage:read required" });
  expect(versions).toEqual([version]);
});
