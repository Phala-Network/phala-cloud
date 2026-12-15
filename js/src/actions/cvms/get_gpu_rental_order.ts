import { z } from "zod";
import { defineAction } from "../../utils/define-action";
import { GpuRentalStageStatusSchema } from "./commit_cvm_provision";

/**
 * A CVM allocated to a GPU rental order. The list keeps allocations released
 * by an earlier provisioning attempt, so only the latest one belongs to the
 * order while it is `provisioning` or `active`.
 */
export const GpuRentalOrderCvmAllocationSchema = z
  .object({
    cvm_id: z.union([z.string(), z.number()]).nullish(),
    cvm_app_id: z.string().nullish(),
    cvm_status: z.string().nullish(),
    allocated_at: z.string(),
  })
  .passthrough();
export type GpuRentalOrderCvmAllocation = z.infer<typeof GpuRentalOrderCvmAllocationSchema>;

export const GpuRentalOrderSchema = z
  .object({
    id: z.string(),
    status: GpuRentalStageStatusSchema.shape.status,
    deployment_name: z.string(),
    app_id: z.string().nullish(),
    cvm_allocations: z.array(GpuRentalOrderCvmAllocationSchema),
  })
  .passthrough();
export type GpuRentalOrder = z.infer<typeof GpuRentalOrderSchema>;

export const GetGpuRentalOrderRequestSchema = z.object({
  order_id: z.string().min(1),
});
export type GetGpuRentalOrderRequest = z.infer<typeof GetGpuRentalOrderRequestSchema>;

/**
 * Get a GPU rental order of the current workspace.
 *
 * A paid order is `pending` until its GPUs are allocated, then `provisioning`
 * while its CVM is created, then `active`. `cvm_allocations` names the CVM.
 *
 * @example
 * ```typescript
 * const order = await getGpuRentalOrder(client, { order_id: "gord_xxx" });
 * console.log(order.status, order.cvm_allocations.at(-1)?.cvm_app_id);
 * ```
 */
const { action: getGpuRentalOrder, safeAction: safeGetGpuRentalOrder } = defineAction<
  GetGpuRentalOrderRequest,
  typeof GpuRentalOrderSchema
>(GpuRentalOrderSchema, async (client, request) => {
  const { order_id } = GetGpuRentalOrderRequestSchema.parse(request);
  return await client.get(`/gpu-rental/orders/${encodeURIComponent(order_id)}`);
});

export { getGpuRentalOrder, safeGetGpuRentalOrder };
