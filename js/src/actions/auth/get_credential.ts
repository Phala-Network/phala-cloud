import { z } from "zod";
import { defineSimpleAction } from "../../utils/define-action";

/**
 * Whether a held scope runs on its own (`allow`) or waits for a human to
 * approve each use (`approve`).
 */
export const CredentialScopeModeSchema = z.enum(["allow", "approve"]);
export type CredentialScopeMode = z.infer<typeof CredentialScopeModeSchema>;

export const CredentialScopeSchema = z.object({
  /** A `group:level` name such as `cvms:write`. `write` covers `read` of the same group. */
  scope: z.string(),
  mode: CredentialScopeModeSchema,
});
export type CredentialScope = z.infer<typeof CredentialScopeSchema>;

export const CredentialInfoSchema = z.object({
  kind: z.enum(["session", "api_key", "github_oidc"]),
  workspace_id: z.string(),
  principal: z.object({
    type: z.enum(["member", "service_account"]),
    id: z.string(),
    name: z.string(),
  }),
  credential_id: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  /**
   * `scoped` keys hold only the listed scopes; `legacy` keys keep the full
   * power of their member; null for a session or an OIDC token.
   */
  scope_mode: z.enum(["legacy", "scoped"]).nullable().optional(),
  scopes: z.array(CredentialScopeSchema).default([]),
  app_access: z.object({ mode: z.string() }).passthrough().nullable().optional(),
  expires_at: z.string().nullable().optional(),
  admin: z.boolean().default(false),
});

export type CredentialInfo = z.infer<typeof CredentialInfoSchema>;

/**
 * Describe the credential that signs this request.
 *
 * Returns the scopes the credential holds with their mode, the apps it is
 * limited to, its expiry and the principal it acts as. It carries no secret.
 * Any API key may ask about itself.
 *
 * @example
 * ```typescript
 * const credential = await getCredential(client)
 * const needsApproval = credential.scopes.filter((s) => s.mode === "approve")
 * ```
 */
const { action: getCredential, safeAction: safeGetCredential } = defineSimpleAction<
  typeof CredentialInfoSchema
>(CredentialInfoSchema, async (client) => {
  return await client.get("/auth/credential");
});

export { getCredential, safeGetCredential };
