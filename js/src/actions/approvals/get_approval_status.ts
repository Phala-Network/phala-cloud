import { z } from "zod";
import { defineAction } from "../../utils/define-action";

export const ApprovalStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
  "expired",
  "consumed",
]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const ApprovalStatusResponseSchema = z.object({
  id: z.string(),
  status: ApprovalStatusSchema,
  expires_at: z.string(),
});
export type ApprovalStatusResponse = z.infer<typeof ApprovalStatusResponseSchema>;

export const GetApprovalStatusRequestSchema = z.object({
  /** The `approval_id` of an `ApprovalRequiredError`. */
  id: z.string().min(1),
});
export type GetApprovalStatusRequest = z.infer<typeof GetApprovalStatusRequestSchema>;

/**
 * Poll an approval request.
 *
 * Only the API key that made the request can read it. Once the status is
 * `approved`, send the same request again with `Client.resendWithApproval`.
 *
 * @example
 * ```typescript
 * try {
 *   await stopCvm(client, { id })
 * } catch (error) {
 *   if (error instanceof ApprovalRequiredError) {
 *     const { status } = await getApprovalStatus(client, { id: error.approvalId })
 *   }
 * }
 * ```
 */
const { action: getApprovalStatus, safeAction: safeGetApprovalStatus } = defineAction<
  GetApprovalStatusRequest,
  typeof ApprovalStatusResponseSchema
>(ApprovalStatusResponseSchema, async (client, request) => {
  const { id } = GetApprovalStatusRequestSchema.parse(request);
  return await client.get(`/approvals/${encodeURIComponent(id)}/status`);
});

export { getApprovalStatus, safeGetApprovalStatus };
