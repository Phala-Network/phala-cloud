import { defineAction } from "../../utils/define-action";
import {
  type AaExecuteAppActionRequest,
  AaExecuteAppActionRequestSchema,
  type AaOperation,
  AaOperationSchema,
} from "./schemas";

const { action: executeAaAppAction, safeAction: safeExecuteAaAppAction } = defineAction<
  AaExecuteAppActionRequest,
  typeof AaOperationSchema,
  AaOperation
>(AaOperationSchema, async (client, request) => {
  const { app_id, approvalId, ...body } = AaExecuteAppActionRequestSchema.parse(request);
  return await client.post(`/aa/apps/${encodeURIComponent(app_id)}/execute`, body, {
    headers: approvalId ? { "X-Phala-Approval": approvalId } : undefined,
  });
});

export { executeAaAppAction, safeExecuteAaAppAction };
