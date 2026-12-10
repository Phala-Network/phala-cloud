import { z } from "zod";
import type { Client, SafeResult } from "../../client";
import type { ApiVersion } from "../../types/client";
import { defineAction } from "../../utils/define-action";
import { type AaOperation, AaOperationSchema } from "./schemas";

export const GetAaOperationRequestSchema = z.object({
  op_id: z.string().min(1, "Operation ID is required"),
});

export type GetAaOperationRequest = z.infer<typeof GetAaOperationRequestSchema>;

const { action: getAaOperation, safeAction: safeGetAaOperation } = defineAction<
  GetAaOperationRequest,
  typeof AaOperationSchema,
  AaOperation
>(AaOperationSchema, async (client, request) => {
  const { op_id } = GetAaOperationRequestSchema.parse(request);
  return await client.get(`/aa/ops/${encodeURIComponent(op_id)}`);
});

export const WaitForAaOperationRequestSchema = z.object({
  op_id: z.string().min(1, "Operation ID is required"),
  pollIntervalMs: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().optional(),
});

export type WaitForAaOperationRequest = z.infer<typeof WaitForAaOperationRequestSchema>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForAaOperation<V extends ApiVersion>(
  client: Client<V>,
  request: WaitForAaOperationRequest,
): Promise<AaOperation> {
  const {
    op_id,
    pollIntervalMs = 2000,
    timeoutMs = 180_000,
  } = WaitForAaOperationRequestSchema.parse(request);
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const op = await getAaOperation(client, { op_id });
    if (op.status === "settled") {
      if (op.onchain_reverted) {
        throw new Error(op.error_message || `Cloud AA operation ${op_id} reverted on-chain`);
      }
      return op;
    }
    if (op.status === "refunded" || op.status === "expired" || op.status === "failed") {
      throw new Error(
        op.error_message || `Cloud AA operation ${op_id} ended with status ${op.status}`,
      );
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for Cloud AA operation ${op_id} to settle`);
    }
    await sleep(pollIntervalMs);
  }
}

export async function safeWaitForAaOperation<V extends ApiVersion>(
  client: Client<V>,
  request: WaitForAaOperationRequest,
): Promise<SafeResult<AaOperation>> {
  try {
    const data = await waitForAaOperation(client, request);
    return { success: true, data };
  } catch (error) {
    if (error && typeof error === "object" && ("status" in error || "issues" in error)) {
      return { success: false, error } as SafeResult<AaOperation>;
    }
    return {
      success: false,
      error: {
        name: "Error",
        message: error instanceof Error ? error.message : String(error),
      },
    } as SafeResult<AaOperation>;
  }
}

export { getAaOperation, safeGetAaOperation };
