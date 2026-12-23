import { z } from "zod";
import { defineSimpleAction } from "../utils/define-action";

const amount = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const common = {
  granted_balance: amount,
  tier: z.enum(["LEVEL_1", "LEVEL_2", "PRO", "ENTERPRISE"]),
};

// Older pins expose the workspace ledger, not a combined balance.
export const LegacyBillingBalanceSchema = z.object({
  ...common,
  balance: amount,
  is_post_paid: z.boolean(),
  outstanding_amount: amount,
});

export const BillingBalanceSnapshotSchema = z.object({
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
  read_at: z.string().datetime({ offset: true }),
});

export const BillingBalanceSchema = z.union([
  BillingBalanceSnapshotSchema,
  LegacyBillingBalanceSchema,
]);
export type BillingBalance = z.infer<typeof BillingBalanceSchema>;
export type BillingBalanceSnapshot = z.infer<typeof BillingBalanceSnapshotSchema>;
export type LegacyBillingBalance = z.infer<typeof LegacyBillingBalanceSchema>;

/** Read the current workspace balance. Requires usage:read. */
export const { action: getBillingBalance, safeAction: safeGetBillingBalance } = defineSimpleAction(
  BillingBalanceSchema,
  (client) => client.get("/billing/balance"),
);
