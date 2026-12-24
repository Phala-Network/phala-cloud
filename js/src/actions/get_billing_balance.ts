import { z } from "zod";
import { SUPPORTED_API_VERSIONS, type ApiVersion, type Client, type SafeResult } from "../client";
import { defineAction } from "../utils/define-action";

const amount = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const common = {
  granted_balance: amount,
  tier: z.string(),
};

// Older pins expose the workspace ledger, not a combined balance.
export const LegacyBillingBalanceSchema = z
  .object({
    ...common,
    balance: amount,
    is_post_paid: z.boolean(),
    outstanding_amount: amount,
  })
  .passthrough();

export const BillingBalanceSnapshotSchema = z
  .object({
    ...common,
    balance: amount.nullable(),
    balance_status: z.enum(["available", "unavailable"]),
    balance_mode: z.enum(["standard", "one_balance"]),
    currency: z.literal("USD"),
    workspace_balance: amount,
    billing_mode: z.enum(["prepaid", "prepaid_auto_topup", "post_paid"]),
    outstanding_debt: amount.nullable(),
    unbilled_amount: amount.nullable(),
    is_stale: z.boolean(),
    read_at: z.iso.datetime({ offset: true }),
  })
  .passthrough();

export const BillingBalanceSchema = z.union([
  BillingBalanceSnapshotSchema,
  LegacyBillingBalanceSchema,
]);
export type BillingBalance = z.infer<typeof BillingBalanceSchema>;
export type BillingBalanceSnapshot = z.infer<typeof BillingBalanceSnapshotSchema>;
export type LegacyBillingBalance = z.infer<typeof LegacyBillingBalanceSchema>;

/** Check the calendar date only, not whether a version has shipped. */
export const ApiVersionDateSchema = z.iso.date().refine((date) => !date.startsWith("0000-"));

export type GetBillingBalanceResponse<V extends string> = V extends "2026-12-25" | "2027-01-25"
  ? BillingBalanceSnapshot
  : V extends ApiVersion
    ? LegacyBillingBalance
    : BillingBalance;

export interface BillingBalanceOptions<V extends string = string> {
  /** Send this YYYY-MM-DD version for this request only, even before the SDK pins it. */
  version?: V;
}

const { action, safeAction } = defineAction(
  BillingBalanceSchema,
  (client, options?: BillingBalanceOptions) => {
    if (options?.version === undefined) return client.get("/billing/balance");
    const version = ApiVersionDateSchema.parse(options.version);
    return client.get("/billing/balance", { headers: { "X-Phala-Version": version } });
  },
);

type BalanceClient = Client<ApiVersion>;
type Options = BillingBalanceOptions & { schema?: z.ZodTypeAny | false };

function balanceSchema(client: BalanceClient, options?: Options) {
  const version = options?.version ?? client.config.version;
  if (version === "2026-12-25" || version === "2027-01-25") return BillingBalanceSnapshotSchema;
  // Unlisted dates can be served by either schema, depending on the server's release calendar.
  return (SUPPORTED_API_VERSIONS as readonly string[]).includes(version)
    ? LegacyBillingBalanceSchema
    : BillingBalanceSchema;
}

/** Read the current workspace balance. Requires usage:read. */
export function getBillingBalance(
  client: BalanceClient,
  options: BillingBalanceOptions & { schema: false },
): Promise<unknown>;
export function getBillingBalance<T extends z.ZodTypeAny>(
  client: BalanceClient,
  options: BillingBalanceOptions & { schema: T },
): Promise<z.infer<T>>;
export function getBillingBalance<V extends ApiVersion, Override extends string = V>(
  client: Client<V>,
  options?: BillingBalanceOptions<Override>,
): Promise<GetBillingBalanceResponse<Override>>;
export function getBillingBalance(client: BalanceClient, options?: Options): Promise<unknown> {
  if (options?.schema === false) return action(client, options, { schema: false });
  return action(client, options, { schema: options?.schema ?? balanceSchema(client, options) });
}

export function safeGetBillingBalance(
  client: BalanceClient,
  options: BillingBalanceOptions & { schema: false },
): Promise<SafeResult<unknown>>;
export function safeGetBillingBalance<T extends z.ZodTypeAny>(
  client: BalanceClient,
  options: BillingBalanceOptions & { schema: T },
): Promise<SafeResult<z.infer<T>>>;
export function safeGetBillingBalance<V extends ApiVersion, Override extends string = V>(
  client: Client<V>,
  options?: BillingBalanceOptions<Override>,
): Promise<SafeResult<GetBillingBalanceResponse<Override>>>;
export function safeGetBillingBalance(
  client: BalanceClient,
  options?: Options,
): Promise<SafeResult<unknown>> {
  if (options?.schema === false) return safeAction(client, options, { schema: false });
  return safeAction(client, options, { schema: options?.schema ?? balanceSchema(client, options) });
}
