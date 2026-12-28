import { assert, describe, it, expect, vi, beforeEach } from "vitest";
import { mainnet } from "viem/chains";
import { createClient, type Client } from "../client";
import { RequestError } from "../utils/errors";
import {
  AvailableOSImageSchema,
  getAvailableNodes,
  safeGetAvailableNodes,
  type AvailableNodes,
} from "./get_available_nodes";
import { GetWorkspaceNodesSchema } from "./workspaces/get_workspace_nodes";

// Mock response data matching the API structure
const mockAvailableNodesData: AvailableNodes = {
  tier: "free",
  capacity: {
    max_instances: 16,
    max_vcpu: 16,
    max_memory: 32768,
    max_disk: 640,
  },
  nodes: [
    {
      node: "usw5",
      teepod_id: 1,
      teepod_id_hashid: "teepod_test1",
      node_id_hashid: "node_test42",
      name: "teepod-1",
      listed: true,
      resource_score: 0.8,
      remaining_vcpu: 8,
      remaining_memory: 16000,
      remaining_cvm_slots: 4,
      images: [
        {
          name: "ubuntu",
          slug: "dstack-0.6.0-rc1",
          release: "0.6.0-rc1",
          published_at: "2026-09-07T12:00:00Z",
          is_dev: false,
          version: [0, 6, 0],
          os_image_hash: null,
          requires_gpu: false,
          supports_cpu: true,
          supports_gpu: true,
          enabled: true,
        },
      ],
      dedicated_for_team_id: null,
      support_onchain_kms: false,
      fmspc: null,
      device_id: null,
      device_ids: [],
      kms_list: [],
    },
  ],
  kms_list: [
    {
      id: "kms_1",
      slug: "kms_1",
      url: "https://kms.example.com",
      version: "1.0.0",
      chain_id: 1,
      kms_contract_address: "0xabc",
      gateway_app_id: "0xdef",
      chain: mainnet,
    },
  ],
};

it("preserves a four-component OS image version", () => {
  const image = AvailableOSImageSchema.parse({
    name: "dstack-0.5.4.1",
    is_dev: false,
    version: [0, 5, 4, 1],
  });
  expect(image.version).toEqual([0, 5, 4, 1]);
});

describe("getAvailableNodes", () => {
  let mockClient: Client;

  beforeEach(() => {
    vi.clearAllMocks();

    mockClient = createClient({ apiKey: "test" });
  });

  describe("API routing & basic success", () => {
    it("should call correct endpoint and return data", async () => {
      vi.spyOn(mockClient, "get").mockResolvedValueOnce(mockAvailableNodesData);

      const result = await getAvailableNodes(mockClient);

      expect(mockClient.get).toHaveBeenCalledWith("/teepods/available");
      expect(result).toEqual(mockAvailableNodesData);
      expect(result.nodes[0]?.images[0]).toMatchObject({
        slug: "dstack-0.6.0-rc1",
        release: "0.6.0-rc1",
        supports_cpu: true,
        supports_gpu: true,
      });
    });
  });

  describe("error handling", () => {
    it("should throw on API errors", async () => {
      vi.spyOn(mockClient, "get").mockRejectedValueOnce(new Error("API error"));

      await expect(getAvailableNodes(mockClient)).rejects.toThrow("API error");
    });
  });

  describe("edge cases", () => {
    it("should allow extra fields for forward compatibility", async () => {
      const extra = { ...mockAvailableNodesData, extra_field: "extra" };
      vi.spyOn(mockClient, "get").mockResolvedValueOnce(extra);

      const result = await getAvailableNodes(mockClient);

      expect(result).toMatchObject({ ...mockAvailableNodesData, extra_field: "extra" });
    });

    it("should handle empty nodes array", async () => {
      const emptyNodes = { ...mockAvailableNodesData, nodes: [] };
      vi.spyOn(mockClient, "get").mockResolvedValueOnce(emptyNodes);

      const result = await getAvailableNodes(mockClient);

      expect(result.nodes).toEqual([]);
    });
  });

  describe("safeGetAvailableNodes", () => {
    it("should return SafeResult on success", async () => {
      vi.spyOn(mockClient, "get").mockResolvedValueOnce(mockAvailableNodesData);

      const result = await safeGetAvailableNodes(mockClient);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual(mockAvailableNodesData);
      }
    });

    it("should return error result on API failure", async () => {
      const error = new RequestError("fail", { status: 500 });
      vi.spyOn(mockClient, "get").mockRejectedValueOnce(error);

      const result = await safeGetAvailableNodes(mockClient);

      expect(result.success).toBe(false);
      if (!result.success) {
        assert.instanceOf(result.error, RequestError);
        expect(result.error.isRequestError).toBe(true);
        expect(result.error.status).toBe(500);
      }
    });
  });
});


describe("workspace node catalog", () => {
  it("preserves the physical node name separately from the Teepod name", () => {
    const response = GetWorkspaceNodesSchema.parse({
      items: [{ object_type: "node", id: 7, name: "teepod-display", node: "usw5" }],
      total: 1, page: 1, page_size: 30, pages: 1,
    });
    expect(response.items[0]).toMatchObject({ id: 7, name: "teepod-display", node: "usw5" });
  });
});
