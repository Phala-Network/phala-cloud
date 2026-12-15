import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "../../client";
import { getGpuRentalOrder, safeGetGpuRentalOrder } from "./get_gpu_rental_order";

// Trimmed GET /gpu-rental/orders/{order_id} response of an order whose CVM
// was created after an earlier allocation was rolled back.
const ORDER = {
  id: "gord_0123456789",
  status: "provisioning",
  deployment_name: "my-app",
  app_id: "aa".repeat(20),
  pricing_plan: "on_demand",
  cvm_allocations: [
    {
      id: 1,
      cvm_id: 11,
      cvm_app_id: null,
      cvm_status: "deleted",
      allocated_at: "2026-12-16T00:00:00+00:00",
    },
    {
      id: 2,
      cvm_id: "cvm_abc",
      cvm_app_id: "aa".repeat(20),
      cvm_status: "starting",
      allocated_at: "2026-12-16T01:00:00+00:00",
    },
  ],
};

describe("getGpuRentalOrder", () => {
  let client: Client;

  beforeEach(() => {
    client = new Client({ apiKey: "test-key", baseURL: "https://test-api.example.com" });
  });

  it("reads the order of the current workspace and keeps every allocation", async () => {
    vi.spyOn(client, "get").mockResolvedValue(ORDER);

    const order = await getGpuRentalOrder(client, { order_id: "gord_0123456789" });

    expect(client.get).toHaveBeenCalledWith("/gpu-rental/orders/gord_0123456789");
    expect(order.status).toBe("provisioning");
    expect(order.pricing_plan).toBe("on_demand");
    expect(order.cvm_allocations.map((allocation) => allocation.cvm_id)).toEqual([11, "cvm_abc"]);
  });

  it("rejects an order status the API does not define", async () => {
    vi.spyOn(client, "get").mockResolvedValue({ ...ORDER, status: "unknown" });

    const result = await safeGetGpuRentalOrder(client, { order_id: "gord_0123456789" });

    expect(result.success).toBe(false);
  });
});
