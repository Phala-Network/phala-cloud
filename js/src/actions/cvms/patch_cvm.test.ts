import { assert, describe, it, expect, vi, beforeEach } from "vitest";
import { patchCvm, safePatchCvm, PatchCvmRequestSchema } from "./patch_cvm";
import { PhalaCloudError } from "../../utils/errors";
import { Client } from "../../client";

function make465Error() {
  return new PhalaCloudError("Compose hash registration required", {
    status: 465,
    statusText: "Hash Registration Required",
    detail: {
      error_code: "HASH_REGISTRATION_REQUIRED",
      message: "Compose hash registration required",
      details: [
        { field: "compose_hash", value: "0xabc123" },
        { field: "app_id", value: "0xdef456" },
        { field: "device_id", value: "0x789abc" },
        {
          field: "kms_info",
          value: {
            id: "1",
            slug: "ethereum",
            url: "https://kms.example.com",
            version: "1.0.0",
            chain_id: 8453,
            kms_contract_address: "0xkms123",
            gateway_app_id: "0xgateway123",
          },
        },
      ],
    },
  });
}

describe("patchCvm", () => {
  let mockClient: Client;

  beforeEach(() => {
    mockClient = new Client({ apiKey: "test-api-key" });
    vi.spyOn(mockClient, "patch").mockResolvedValue(undefined);
  });

  describe("PatchCvmRequestSchema", () => {
    it("should validate valid request with id", () => {
      const result = PatchCvmRequestSchema.safeParse({
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });
      expect(result.success).toBe(true);
    });

    it("should reject empty id", () => {
      const result = PatchCvmRequestSchema.safeParse({
        id: "",
        docker_compose_file: "version: '3'",
      });
      expect(result.success).toBe(false);
    });

    it("should reject missing CVM identifier", () => {
      const result = PatchCvmRequestSchema.safeParse({
        docker_compose_file: "version: '3'",
      });
      expect(result.success).toBe(false);
    });
  });

  describe("patchCvm action", () => {
    it("should accept no_change without correlation_id", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        status: "no_change",
        message: "Compose configuration unchanged",
      });

      const result = await patchCvm(mockClient, {
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });

      expect(result.requiresOnChainHash).toBe(false);
      if (!result.requiresOnChainHash) {
        expect(result.correlationId).toBe("");
      }
    });

    it("exposes the prepared compose hash fields", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        status: "prepared",
        message: "Prepared. Nothing was applied.",
        correlation_id: "",
        compose_hash: "ab".repeat(32),
        compose_hash_changed: true,
        onchain_kms: false,
        port_policy_unlisted_ports: [],
      });

      const result = await patchCvm(mockClient, {
        id: "test-cvm-id",
        public_logs: true,
        prepareOnly: true,
      });

      expect(result).toEqual({
        requiresOnChainHash: false,
        correlationId: "",
        status: "prepared",
        message: "Prepared. Nothing was applied.",
        composeHash: "ab".repeat(32),
        composeHashChanged: true,
        onchainKms: false,
        portPolicyUnlistedPorts: [],
      });
    });

    it("preserves an explicit empty pre-launch script in the request body", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        pre_launch_script: "",
      });

      expect(mockClient.patch).toHaveBeenCalledWith("/cvms/test-cvm-id", {
        pre_launch_script: "",
      }, { headers: {} });
    });

    it("sends gpus in the backend GpuConfig shape and instance_type", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        instance_type: "h200.small",
        gpus: {
          gpus: [{ slot: "0000:18:00.0", product_id: "10de:2335" }, { slot: "0000:2a:00.0" }],
          attach_mode: "listed",
        },
      });

      expect(mockClient.patch).toHaveBeenCalledWith("/cvms/test-cvm-id", {
        instance_type: "h200.small",
        gpus: {
          gpus: [{ slot: "0000:18:00.0", product_id: "10de:2335" }, { slot: "0000:2a:00.0" }],
          attach_mode: "listed",
        },
      }, { headers: {} });
    });

    it("sends the compose merge patch, init_scripts and confirm_data_wipe", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        compose: {
          secure_time: true,
          gateway_enabled: false,
          swap_size: null,
          event_log_version: 2,
          port_policy: { ports: [{ port: 8080, pp: true }], restrict_mode: true },
          requirements: { ephemeral_data_disk: true, launch_token_hash: null },
        },
        init_scripts: ["docker_cleanup"],
        confirm_data_wipe: true,
      });

      expect(mockClient.patch).toHaveBeenCalledWith("/cvms/test-cvm-id", {
        compose: {
          secure_time: true,
          gateway_enabled: false,
          swap_size: null,
          event_log_version: 2,
          port_policy: { ports: [{ port: 8080, pp: true }], restrict_mode: true },
          requirements: { ephemeral_data_disk: true, launch_token_hash: null },
        },
        init_scripts: ["docker_cleanup"],
        confirm_data_wipe: true,
      }, { headers: {} });
    });

    it("sends the gpu_policy object exactly as given", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });
      const gpuPolicy = { allow_devtools: true, attest_gpu: false };

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        compose: { requirements: { gpu_policy: gpuPolicy } },
      });

      expect(mockClient.patch).toHaveBeenCalledWith(
        "/cvms/test-cvm-id",
        { compose: { requirements: { gpu_policy: gpuPolicy } } },
        { headers: {} },
      );
    });

    it("sends gpu_policy: null to reset the policy", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        compose: { requirements: { gpu_policy: null } },
      });

      expect(mockClient.patch).toHaveBeenCalledWith(
        "/cvms/test-cvm-id",
        { compose: { requirements: { gpu_policy: null } } },
        { headers: {} },
      );
    });

    it("does not add gpu_policy to the body when it is not set", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        compose: { requirements: { health_check: true } },
      });

      const call = vi.mocked(mockClient.patch).mock.calls[0];
      assert.isDefined(call);
      const [, body] = call;
      assert(body && typeof body === "object" && "compose" in body);
      const { compose } = body;
      assert(compose && typeof compose === "object" && "requirements" in compose);
      const { requirements } = compose;
      assert(requirements && typeof requirements === "object");
      expect(requirements).toEqual({ health_check: true });
      expect("gpu_policy" in requirements).toBe(false);
    });

    it("rejects a gpu_policy key of the wrong type before sending", () => {
      const result = PatchCvmRequestSchema.safeParse({
        id: "test-cvm-id",
        compose: { requirements: { gpu_policy: { attest_gpu: "no" } } },
      });
      expect(result.success).toBe(false);
    });

    it("sends an init script name it does not know without rejecting it", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, {
        id: "test-cvm-id",
        init_scripts: ["future_script", "docker_cleanup"],
      });

      expect(mockClient.patch).toHaveBeenCalledWith("/cvms/test-cvm-id", {
        init_scripts: ["future_script", "docker_cleanup"],
      }, { headers: {} });
    });

    it.each([{ restrict_mode: true }, { ports: [{ port: 443 }] }])(
      "sends compose.port_policy %j without the defaulted fields",
      async (port_policy) => {
        vi.mocked(mockClient.patch).mockResolvedValue({
          correlation_id: "corr-123",
        });

        await patchCvm(mockClient, { id: "test-cvm-id", compose: { port_policy } });

        expect(mockClient.patch).toHaveBeenCalledWith("/cvms/test-cvm-id", {
          compose: { port_policy },
        }, { headers: {} });
      },
    );

    it("rejects the old {count, product_name} gpus shape", () => {
      const result = PatchCvmRequestSchema.safeParse({
        id: "test-cvm-id",
        gpus: { count: 1, product_name: "H200" },
      });
      expect(result.success).toBe(false);
    });

    it("sends X-Prepare-Only and keeps prepareOnly out of the body", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      await patchCvm(mockClient, { id: "test-cvm-id", public_logs: true, prepareOnly: true });

      expect(mockClient.patch).toHaveBeenCalledWith(
        "/cvms/test-cvm-id",
        { public_logs: true },
        { headers: { "X-Prepare-Only": "true" } },
      );
    });

    it("should return accepted result on 202", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      const result = await patchCvm(mockClient, {
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });

      expect(result.requiresOnChainHash).toBe(false);
      if (!result.requiresOnChainHash) {
        expect(result.correlationId).toBe("corr-123");
      }
      expect(mockClient.patch).toHaveBeenCalledWith(
        "/cvms/test-cvm-id",
        expect.objectContaining({ docker_compose_file: "version: '3'" }),
        { headers: {} },
      );
    });

    it("should return hash-required result on 465", async () => {
      vi.mocked(mockClient.patch).mockRejectedValue(make465Error());

      const result = await patchCvm(mockClient, {
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });

      expect(result.requiresOnChainHash).toBe(true);
      if (result.requiresOnChainHash) {
        expect(result.composeHash).toBe("0xabc123");
        expect(result.appId).toBe("0xdef456");
        expect(result.deviceId).toBe("0x789abc");
        expect(result.kmsInfo).toBeDefined();
      }
    });

    it("should throw on non-465 errors", async () => {
      const error = new PhalaCloudError("Not found", {
        status: 404,
        statusText: "Not Found",
        detail: "CVM not found",
      });
      vi.mocked(mockClient.patch).mockRejectedValue(error);

      await expect(
        patchCvm(mockClient, { id: "test-cvm-id", docker_compose_file: "version: '3'" }),
      ).rejects.toThrow();
    });
  });

  describe("safePatchCvm", () => {
    it("should return success for accepted result", async () => {
      vi.mocked(mockClient.patch).mockResolvedValue({
        correlation_id: "corr-123",
      });

      const result = await safePatchCvm(mockClient, {
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.requiresOnChainHash).toBe(false);
      }
    });

    it("should return success for 465 hash-required result", async () => {
      vi.mocked(mockClient.patch).mockRejectedValue(make465Error());

      const result = await safePatchCvm(mockClient, {
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.requiresOnChainHash).toBe(true);
      }
    });

    it("should return error for non-465 failures", async () => {
      const error = new PhalaCloudError("Not found", {
        status: 404,
        statusText: "Not Found",
        detail: "CVM not found",
      });
      vi.mocked(mockClient.patch).mockRejectedValue(error);

      const result = await safePatchCvm(mockClient, {
        id: "test-cvm-id",
        docker_compose_file: "version: '3'",
      });

      expect(result.success).toBe(false);
    });

    it("should return error for invalid request", async () => {
      const result = await safePatchCvm(mockClient, { id: "" });

      expect(result.success).toBe(false);
    });
  });
});
