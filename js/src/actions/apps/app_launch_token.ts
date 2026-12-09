import { z } from "zod";
import { defineAction } from "../../utils/define-action";

export const AppLaunchTokenSchema = z.object({
  /** The issued launch token. Returned only here, once. */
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
 * Issue a new app launch token
 *
 * Issues a token, generating one when `launchToken` is omitted, and returns
 * the plaintext and its hash once. It becomes the app's newest token; the app
 * keeps every token it has issued. Every CVM keeps booting with its current
 * compose. Stage the new hash on the CVMs with `stageAppLaunchToken`, then
 * apply each CVM's draft. Phala Cloud and the node operator can read the
 * token, so it protects only against parties who know the public compose.
 *
 * @example
 * ```typescript
 * import { createClient, setAppLaunchToken, stageAppLaunchToken } from '@phala/cloud'
 *
 * const client = createClient()
 * const { launch_token } = await setAppLaunchToken(client, { appId: 'abc123' })
 * await stageAppLaunchToken(client, { appId: 'abc123', target: 'newest' })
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

export const AppLaunchTokenStateSchema = z.enum(["off", "on", "changing"]);
export type AppLaunchTokenState = z.infer<typeof AppLaunchTokenStateSchema>;

export const AppLaunchTokenCvmStatusSchema = z.object({
  vm_uuid: z.string(),
  name: z.string().nullable(),
  /** Whether the stored compose carries a hash; null when it could not be read. */
  requires_token: z.boolean().nullable(),
  /** Whether the CVM is already where the change is going. */
  at_target: z.boolean(),
  has_staged_change: z.boolean(),
  /** The hash the CVM's stored compose carries; null when it carries none. */
  launch_token_hash: z.string().nullable(),
  /** The hash the draft leaves the CVM with; null when the draft removes the hash. */
  staged_launch_token_hash: z.string().nullable(),
});

export type AppLaunchTokenCvmStatus = z.infer<typeof AppLaunchTokenCvmStatusSchema>;

export const AppLaunchTokenStatusSchema = z.object({
  /** `off`: no CVM carries a hash; `on`: every CVM carries the same one; `changing`: otherwise. */
  state: AppLaunchTokenStateSchema,
  /** Where the CVMs are going: to `target_hash` (`token`) or to no hash (`none`); null when idle. */
  change_target: z.enum(["token", "none"]).nullable(),
  /** Hash of the token the change moves to. Never the token. */
  target_hash: z.string().nullable(),
  cvm_total: z.number(),
  cvm_applied: z.number(),
  cvms: z.array(AppLaunchTokenCvmStatusSchema),
});

export type AppLaunchTokenStatus = z.infer<typeof AppLaunchTokenStatusSchema>;

export const AppIdRequestSchema = z.object({ appId: z.string().min(1) });
export type GetAppLaunchTokenStatusRequest = z.input<typeof AppIdRequestSchema>;

/**
 * Read the app's launch token status
 *
 * Returns whether the launch token is off, on or being changed, how many CVMs
 * reached the change, and for each CVM the hash its stored compose carries and
 * the hash its draft sets. Never returns a token.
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
  /** Stage the newest token's hash, or the removal of the hash. */
  target: z.enum(["newest", "none"]),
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
  /** Unified diff of the CVM's effective compose for this change; null when skipped or on error. */
  diff: z.string().nullish(),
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
 *   target: 'newest',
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

export type CancelAppLaunchTokenChangeRequest = z.input<typeof AppIdRequestSchema>;

/**
 * Cancel a staged launch token change
 *
 * Removes only the staged launch token entries from every CVM's draft; other
 * staged entries stay. No token is touched, and repeating the call changes
 * nothing.
 */
const { action: cancelAppLaunchTokenChange, safeAction: safeCancelAppLaunchTokenChange } =
  defineAction<CancelAppLaunchTokenChangeRequest, z.ZodVoid>(z.void(), async (client, request) => {
    const { appId } = AppIdRequestSchema.parse(request);
    await client.post(`/apps/${encodeURIComponent(appId)}/launch-token/cancel`, {});
    return undefined;
  });

export {
  setAppLaunchToken,
  safeSetAppLaunchToken,
  getAppLaunchTokenStatus,
  safeGetAppLaunchTokenStatus,
  stageAppLaunchToken,
  safeStageAppLaunchToken,
  cancelAppLaunchTokenChange,
  safeCancelAppLaunchTokenChange,
};
