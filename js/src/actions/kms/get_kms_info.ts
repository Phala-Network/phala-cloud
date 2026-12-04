import { z } from "zod";
import type { Client } from "../../client";
import { KmsInfoSchema, KmsInfo } from "../../types/kms_info";
import { defineAction } from "../../utils/define-action";

export const GetKmsInfoRequestSchema = z.object({
  kms_id: z.string().min(1, "KMS ID is required"),
});

export type GetKmsInfoRequest = z.infer<typeof GetKmsInfoRequestSchema>;

/**
 * Get information about a specific KMS
 *
 * @deprecated Use getKmsContract instead.
 * @param client - The API client
 * @param request - Request parameters
 * @param request.kms_id - ID of the KMS to get information for
 * @param parameters - Optional behavior parameters
 * @returns KMS information
 *
 * @example
 * ```typescript
 * const info = await getKmsInfo(client, { kms_id: "kms-123" })
 * ```
 */
const { action: getKmsInfo, safeAction: safeGetKmsInfo } = defineAction<
  GetKmsInfoRequest,
  typeof KmsInfoSchema,
  KmsInfo
>(KmsInfoSchema, async (client, request) => {
  const validatedRequest = GetKmsInfoRequestSchema.parse(request);
  // Pinned to the node-keyed shape: {kms_id} resolves a KMS node. From API
  // version 2026-06-23 the same path resolves a contract; use getKmsContract.
  return await client.get(`/kms/${validatedRequest.kms_id}`, {
    headers: { "X-Phala-Version": "2026-05-22" },
  });
});

export { getKmsInfo, safeGetKmsInfo };
