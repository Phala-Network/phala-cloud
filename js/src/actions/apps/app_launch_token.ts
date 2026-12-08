import { z } from "zod";
import { defineAction } from "../../utils/define-action";

export const AppLaunchTokenSchema = z.object({
  /** The app's new pending launch token. Returned only here, once. */
  launch_token: z.string(),
  /** Value for `requirements.launch_token_hash` of every CVM of the app. */
  launch_token_hash: z.string(),
});

export type AppLaunchToken = z.infer<typeof AppLaunchTokenSchema>;

export const SetAppLaunchTokenRequestSchema = z.object({
  appId: z.string().min(1),
  /** Token to set (at least 32 bytes). Omit to have Phala Cloud generate one. */
  launchToken: z.string().optional(),
});

export type SetAppLaunchTokenRequest = z.input<typeof SetAppLaunchTokenRequestSchema>;

/**
 * Stage a new app launch token
 *
 * Stores the token as the app's pending token, generating one when
 * `launchToken` is omitted, and returns the plaintext and its hash once. Every
 * CVM keeps booting with its current compose. Stage the new hash on the CVMs
 * with `stageAppLaunchToken`, apply each CVM's draft, then call
 * `promoteAppLaunchToken`. Phala Cloud and the node operator can read the
 * token, so it protects only against parties who know the public compose.
 *
 * @example
 * ```typescript
 * import { createClient, setAppLaunchToken, stageAppLaunchToken } from '@phala/cloud'
 *
 * const client = createClient()
 * const { launch_token } = await setAppLaunchToken(client, { appId: 'abc123' })
 * await stageAppLaunchToken(client, { appId: 'abc123', target: 'pending' })
 * ```
 */
const { action: setAppLaunchToken, safeAction: safeSetAppLaunchToken } = defineAction<
  SetAppLaunchTokenRequest,
  typeof AppLaunchTokenSchema
>(AppLaunchTokenSchema, async (client, request) => {
  const { appId, launchToken } = SetAppLaunchTokenRequestSchema.parse(request);
  return await client.post(
    `/apps/${appId}/launch-token`,
    launchToken === undefined ? {} : { launch_token: launchToken },
  );
});

export const ClearAppLaunchTokenRequestSchema = z.object({
  appId: z.string().min(1),
});

export type ClearAppLaunchTokenRequest = z.input<typeof ClearAppLaunchTokenRequestSchema>;

/**
 * Clear the app launch tokens
 *
 * Removes the active and the pending token. Refused (409) while a CVM of the
 * app still carries a `requirements.launch_token_hash`: stage its removal with
 * `stageAppLaunchToken({ target: 'none' })` and apply the drafts first.
 *
 * @example
 * ```typescript
 * import { createClient, clearAppLaunchToken } from '@phala/cloud'
 *
 * const client = createClient()
 * await clearAppLaunchToken(client, { appId: 'abc123' })
 * ```
 */
const { action: clearAppLaunchToken, safeAction: safeClearAppLaunchToken } = defineAction<
  ClearAppLaunchTokenRequest,
  z.ZodVoid
>(z.void(), async (client, request) => {
  const { appId } = ClearAppLaunchTokenRequestSchema.parse(request);
  await client.delete(`/apps/${appId}/launch-token`);
  return undefined;
});

export const AppLaunchTokenSlotSchema = z.enum(["active", "pending", "none", "stale", "unknown"]);
export type AppLaunchTokenSlot = z.infer<typeof AppLaunchTokenSlotSchema>;

export const AppLaunchTokenHashesSchema = z.object({
  /** Hash of the token CVMs boot with. Never the token. */
  active_hash: z.string().nullable(),
  /** Hash of the staged token. Never the token. */
  pending_hash: z.string().nullable(),
});

export type AppLaunchTokenHashes = z.infer<typeof AppLaunchTokenHashesSchema>;

export const AppLaunchTokenCvmStatusSchema = z.object({
  vm_uuid: z.string(),
  name: z.string().nullable(),
  /** The hash the CVM's stored compose carries. */
  launch_token_hash: z.string().nullable(),
  /**
   * Which token that hash names: `none` (no hash), `stale` (a hash neither token
   * opens, so the CVM cannot boot) or `unknown` (the compose could not be read).
   */
  slot: AppLaunchTokenSlotSchema,
  has_staged_hash_change: z.boolean(),
  /** The hash the CVM's draft leaves it with; null when the draft removes the hash. */
  staged_launch_token_hash: z.string().nullable(),
});

export type AppLaunchTokenCvmStatus = z.infer<typeof AppLaunchTokenCvmStatusSchema>;

export const AppLaunchTokenStatusSchema = AppLaunchTokenHashesSchema.extend({
  cvms: z.array(AppLaunchTokenCvmStatusSchema),
});

export type AppLaunchTokenStatus = z.infer<typeof AppLaunchTokenStatusSchema>;

export const AppIdRequestSchema = z.object({ appId: z.string().min(1) });
export type GetAppLaunchTokenStatusRequest = z.input<typeof AppIdRequestSchema>;

/**
 * Read the app's launch token status
 *
 * Returns the hashes of the active and pending tokens (never the tokens) and,
 * for each CVM, the hash its stored compose carries and the slot that names.
 */
const { action: getAppLaunchTokenStatus, safeAction: safeGetAppLaunchTokenStatus } = defineAction<
  GetAppLaunchTokenStatusRequest,
  typeof AppLaunchTokenStatusSchema
>(AppLaunchTokenStatusSchema, (client, request) => {
  const { appId } = AppIdRequestSchema.parse(request);
  return client.get(`/apps/${encodeURIComponent(appId)}/launch-token`);
});

export const StageAppLaunchTokenRequestSchema = z.object({
  appId: z.string().min(1),
  /** Stage the pending token's hash, or the removal of the hash. */
  target: z.enum(["pending", "none"]),
  /** Check and preview every CVM without storing any draft. */
  dryRun: z.boolean().optional(),
});

export type StageAppLaunchTokenRequest = z.input<typeof StageAppLaunchTokenRequestSchema>;

export const StagedAppLaunchTokenCvmSchema = z.object({
  vm_uuid: z.string(),
  name: z.string().nullable(),
  /** `staged`: added to the draft; `preview`: dry run; `skipped`: already at the target. */
  status: z.enum(["staged", "preview", "skipped", "error"]),
  current_compose_hash: z.string().nullable(),
  preview_compose_hash: z.string().nullable(),
  /** The compose hash changes on a contract-owned KMS, so applying needs on-chain registration. */
  needs_onchain_registration: z.boolean().nullable(),
  error_code: z.string().nullish(),
  error_message: z.string().nullish(),
});

export type StagedAppLaunchTokenCvm = z.infer<typeof StagedAppLaunchTokenCvmSchema>;

export const StageAppLaunchTokenResultSchema = z.object({
  /** The hash staged; null when removing the hash. */
  target_hash: z.string().nullable(),
  dry_run: z.boolean(),
  cvms: z.array(StagedAppLaunchTokenCvmSchema),
});

export type StageAppLaunchTokenResult = z.infer<typeof StageAppLaunchTokenResultSchema>;

/**
 * Stage the launch token hash on every CVM of the app
 *
 * Adds a draft entry per CVM that changes only `requirements.launch_token_hash`.
 * Nothing is applied and no CVM restarts: apply each CVM's draft afterwards. A
 * CVM that fails is reported in its own result and does not stop the others.
 *
 * @example
 * ```typescript
 * const preview = await stageAppLaunchToken(client, {
 *   appId: 'abc123',
 *   target: 'pending',
 *   dryRun: true,
 * })
 * ```
 */
const { action: stageAppLaunchToken, safeAction: safeStageAppLaunchToken } = defineAction<
  StageAppLaunchTokenRequest,
  typeof StageAppLaunchTokenResultSchema
>(StageAppLaunchTokenResultSchema, (client, request) => {
  const { appId, target, dryRun } = StageAppLaunchTokenRequestSchema.parse(request);
  return client.post(`/apps/${encodeURIComponent(appId)}/launch-token/stage`, {
    target,
    dry_run: dryRun ?? false,
  });
});

export type PromoteAppLaunchTokenRequest = z.input<typeof AppIdRequestSchema>;

/**
 * Promote the pending launch token
 *
 * Makes the pending token the active one and drops the old active token.
 * Refused (409) while a CVM of the app still carries the old hash: apply the
 * staged drafts first.
 */
const { action: promoteAppLaunchToken, safeAction: safePromoteAppLaunchToken } = defineAction<
  PromoteAppLaunchTokenRequest,
  typeof AppLaunchTokenHashesSchema
>(AppLaunchTokenHashesSchema, (client, request) => {
  const { appId } = AppIdRequestSchema.parse(request);
  return client.post(`/apps/${encodeURIComponent(appId)}/launch-token/promote`, {});
});

export type DiscardAppLaunchTokenRequest = z.input<typeof AppIdRequestSchema>;

/**
 * Discard the pending launch token
 *
 * Keeps the active token. Refused (409) while a CVM of the app still carries
 * the pending token's hash. Repeating the call changes nothing.
 */
const { action: discardAppLaunchToken, safeAction: safeDiscardAppLaunchToken } = defineAction<
  DiscardAppLaunchTokenRequest,
  z.ZodVoid
>(z.void(), async (client, request) => {
  const { appId } = AppIdRequestSchema.parse(request);
  await client.delete(`/apps/${encodeURIComponent(appId)}/launch-token/pending`);
  return undefined;
});

export {
  setAppLaunchToken,
  safeSetAppLaunchToken,
  clearAppLaunchToken,
  safeClearAppLaunchToken,
  getAppLaunchTokenStatus,
  safeGetAppLaunchTokenStatus,
  stageAppLaunchToken,
  safeStageAppLaunchToken,
  promoteAppLaunchToken,
  safePromoteAppLaunchToken,
  discardAppLaunchToken,
  safeDiscardAppLaunchToken,
};
