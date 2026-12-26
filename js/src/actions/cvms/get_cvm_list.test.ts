import { describe, it, expect, vi, beforeEach, type MockInstance } from "vitest";
import { type Client, createClient } from "../../client";
import { getCvmList, GetCvmListRequestSchema, safeGetCvmList } from "./get_cvm_list";
import type { CvmInfoV20251028, PaginatedCvmInfosV20251028 } from "../../types/cvm_info_v20251028";

// Mock response data matching the API structure
const mockCvmData: CvmInfoV20251028 = {
  hosted: {
    id: "vm-123",
    name: "test-vm",
    status: "running",
    uptime: "24h",
    app_url: "https://app.example.com",
    app_id: "app-123",
    instance_id: "instance-123",
    configuration: {},
    exited_at: null,
    boot_progress: null,
    boot_error: null,
    shutdown_progress: null,
    image_version: "1.0.0",
  },
  name: "test-cvm",
  managed_user: {
    id: 1,
    username: "testuser",
  },
  node: {
    id: 1,
    name: "test-node",
    region_identifier: "us-west-1",
  },
  listed: true,
  status: "running",
  in_progress: false,
  dapp_dashboard_url: "https://dashboard.example.com",
  syslog_endpoint: "https://syslog.example.com",
  allow_upgrade: true,
  project_id: "project-123",
  project_type: "webapp",
  billing_period: "monthly",
  kms_info: {
    id: "kms-123",
    slug: "test-kms",
    url: "https://kms.example.com",
    version: "1.0.0",
    chain_id: 1,
    kms_contract_address: "0x1234567890123456789012345678901234567890",
    gateway_app_id: "0x1234567890abcdef1234567890abcdef12345678",
  },
  vcpu: 2,
  memory: 4096,
  disk_size: 40,
  gateway_domain: "gateway.example.com",
  public_urls: [
    {
      app: "https://app.example.com",
      instance: "https://instance.example.com",
    },
  ],
};

const mockCvmListData: PaginatedCvmInfosV20251028 = {
  items: [mockCvmData],
  total: 1,
  page: 1,
  page_size: 10,
  pages: 1,
};

describe("getCvmList", () => {
  let client: Client<"2025-10-28">;
  let mockGet: MockInstance<typeof client.get>;

  beforeEach(() => {
    // Use v20251028 version since mock data is in that format
    client = createClient({
      apiKey: "test-api-key",
      baseURL: "https://api.test.com",
      version: "2025-10-28",
    });
    mockGet = vi.spyOn(client, "get").mockResolvedValue(undefined);
  });

  describe("API routing & basic success", () => {
    it("should call correct endpoint with query params", async () => {
      mockGet.mockResolvedValue(mockCvmListData);

      const result = await getCvmList(client, {
        page: 2,
        page_size: 20,
        family: "gpu",
        instance_types: ["h200.small", "h200.large"],
      });

      expect(mockGet).toHaveBeenCalledWith("/cvms/paginated", {
        params: {
          page: 2,
          page_size: 20,
          family: "gpu",
          instance_types: ["h200.small", "h200.large"],
        },
      });
      expect(result).toMatchObject(mockCvmListData);
      expect(result.items).toHaveLength(1);
    });
  });

  describe("request validation", () => {
    it.each(["user_id", "teepod_id", "node_id"])("rejects removed %s filter", (filterName) => {
      expect(() => GetCvmListRequestSchema.parse({ [filterName]: "deprecated" })).toThrow();
    });
  });

  describe("error handling", () => {
    it("should throw on API errors", async () => {
      const apiError = new Error("API Error");
      mockGet.mockRejectedValue(apiError);

      await expect(getCvmList(client)).rejects.toThrow("API Error");
    });
  });

  describe("edge cases", () => {
    it("should work without parameters", async () => {
      mockGet.mockResolvedValue(mockCvmListData);

      const result = await getCvmList(client);

      expect(mockGet).toHaveBeenCalledWith("/cvms/paginated", { params: {} });
      expect(result).toMatchObject(mockCvmListData);
    });

    it("should handle partial query parameters", async () => {
      mockGet.mockResolvedValue(mockCvmListData);

      await getCvmList(client, { page: 1 });

      expect(mockGet).toHaveBeenCalledWith("/cvms/paginated", {
        params: { page: 1 },
      });
    });
  });

  describe("safeGetCvmList", () => {
    it("should return SafeResult on success", async () => {
      mockGet.mockResolvedValue(mockCvmListData);

      const result = await safeGetCvmList(client);

      expect(mockGet).toHaveBeenCalledWith("/cvms/paginated", { params: {} });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toMatchObject(mockCvmListData);
        expect(result.data.items).toHaveLength(1);
      }
    });

    it("should handle query parameters correctly in safe version", async () => {
      mockGet.mockResolvedValue(mockCvmListData);

      await safeGetCvmList(client, {
        page: 2,
        page_size: 20,
        family: "cpu",
        instance_types: ["tdx.small"],
      });

      expect(mockGet).toHaveBeenCalledWith("/cvms/paginated", {
        params: {
          page: 2,
          page_size: 20,
          family: "cpu",
          instance_types: ["tdx.small"],
        },
      });
    });
  });
}); 