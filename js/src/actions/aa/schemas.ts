import { z } from "zod";

export const AaAccountSchema = z
  .object({
    account_address: z.string(),
    account_standard: z.string(),
    entrypoint_version: z.string(),
    active_validator_type: z.string(),
    signer_address: z.string(),
    pq_recovery_commitment: z.string(),
    key_version: z.number().int(),
    status: z.string(),
    deployed_chains: z.array(z.number().int()),
  })
  .passthrough();

export type AaAccount = z.infer<typeof AaAccountSchema>;

export const AaAppActionSpecSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add_compose_hash"),
    compose_hash: z.string(),
  }),
  z.object({
    action: z.literal("remove_compose_hash"),
    compose_hash: z.string(),
  }),
  z.object({
    action: z.literal("add_device"),
    device_id: z.string(),
  }),
  z.object({
    action: z.literal("remove_device"),
    device_id: z.string(),
  }),
  z.object({
    action: z.literal("set_allow_any_device"),
    allow_any_device: z.boolean(),
  }),
  z.object({
    action: z.literal("advance_app_epoch"),
    next_epoch: z.number().int(),
  }),
  z.object({
    action: z.literal("upgrade_app_contract"),
    new_implementation: z.string(),
  }),
  z.object({
    action: z.literal("disable_upgrades"),
  }),
  z.object({
    action: z.literal("transfer_ownership"),
    new_owner: z.string(),
  }),
  z.object({
    action: z.literal("accept_ownership"),
  }),
]);

export type AaAppActionSpec = z.infer<typeof AaAppActionSpecSchema>;

export const AaDeployAppQuoteRequestSchema = z.object({
  kind: z.literal("deploy_app"),
  chain_id: z.number().int(),
  kms_slug: z.string().min(1),
  device_id: z.string().min(1),
  compose_hash: z.string().min(1),
  allow_any_device: z.boolean().optional(),
  disable_upgrades: z.boolean().optional(),
  require_tcb_up_to_date: z.boolean().optional(),
});

export const AaAppActionQuoteRequestSchema = z.object({
  kind: z.literal("app_action"),
  app_id: z.string().min(1),
  spec: AaAppActionSpecSchema,
});

export const AaQuoteRequestSchema = z.discriminatedUnion("kind", [
  AaDeployAppQuoteRequestSchema,
  AaAppActionQuoteRequestSchema,
]);

export type AaQuoteRequest = z.infer<typeof AaQuoteRequestSchema>;

export const AaQuoteResponseSchema = z
  .object({
    chain_id: z.number().int(),
    account_address: z.string(),
    needs_account_deployment: z.boolean(),
    estimated_gas: z.number().int(),
    eth_usd_rate: z.string(),
    markup_bps: z.number().int(),
    flat_fee_usd: z.string(),
    deployment_cost_usd: z.string(),
    estimated_cost_usd: z.string(),
    max_cost_usd: z.string(),
  })
  .passthrough();

export type AaQuoteResponse = z.infer<typeof AaQuoteResponseSchema>;

export const AaDeployAppRequestSchema = z.object({
  chain_id: z.number().int(),
  kms_slug: z.string().min(1),
  device_id: z.string().min(1),
  compose_hash: z.string().min(1),
  allow_any_device: z.boolean().optional(),
  disable_upgrades: z.boolean().optional(),
  require_tcb_up_to_date: z.boolean().optional(),
  idempotency_key: z.string().optional(),
  approvalId: z.string().optional(),
});

export type AaDeployAppRequest = z.infer<typeof AaDeployAppRequestSchema>;

export const AaExecuteAppActionRequestSchema = z.object({
  app_id: z.string().min(1),
  spec: AaAppActionSpecSchema,
  idempotency_key: z.string().optional(),
  approvalId: z.string().optional(),
});

export type AaExecuteAppActionRequest = z.infer<typeof AaExecuteAppActionRequestSchema>;

export const AaOperationSchema = z
  .object({
    op_id: z.string(),
    status: z.string(),
    chain_id: z.number().int(),
    account_address: z.string(),
    action_kind: z.string(),
    app_id: z.string().nullable().optional(),
    user_op_hash: z.string().nullable().optional(),
    tx_hash: z.string().nullable().optional(),
    includes_account_deployment: z.boolean(),
    estimated_cost_usd: z.string(),
    prepaid_amount_usd: z.string(),
    actual_cost_usd: z.string().nullable().optional(),
    refund_amount_usd: z.string().nullable().optional(),
    adjustment_amount_usd: z.string().nullable().optional(),
    onchain_reverted: z.boolean().nullable().optional(),
    error_message: z.string().nullable().optional(),
    created_at: z.string(),
    submitted_at: z.string().nullable().optional(),
    settled_at: z.string().nullable().optional(),
  })
  .passthrough();

export type AaOperation = z.infer<typeof AaOperationSchema>;
