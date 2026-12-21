import { defineAction } from "../../utils/define-action";
import {
  type AaDeployAppRequest,
  AaDeployAppRequestSchema,
  type AaOperation,
  AaOperationSchema,
} from "./schemas";

const { action: deployAaApp, safeAction: safeDeployAaApp } = defineAction<
  AaDeployAppRequest,
  typeof AaOperationSchema,
  AaOperation
>(AaOperationSchema, async (client, request) => {
  const { approvalId, ...payload } = AaDeployAppRequestSchema.parse(request);
  return await client.post("/aa/deploy-app", payload, {
    headers: approvalId ? { "X-Phala-Approval": approvalId } : undefined,
  });
});

export { deployAaApp, safeDeployAaApp };
