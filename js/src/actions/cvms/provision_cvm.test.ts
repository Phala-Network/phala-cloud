import { assert, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Client, createClient } from "../../client";
import { MAX_COMPOSE_PAYLOAD_BYTES } from "../../types/app_compose";
import { provisionCvm, ProvisionCvmRequestSchema } from "./provision_cvm";

describe("ProvisionCvmRequestSchema", () => {
  describe("manual nonce specification", () => {
    it("should accept nonce and app_id fields", () => {
      const input = {
        name: "test-app",
        instance_type: "tdx.small",
        compose_file: {
          docker_compose_file: "version: '3'\nservices:\n  app:\n    image: nginx",
        },
        kms: "PHALA" as const,
        nonce: 5,
        app_id: "0x97b33782AEeB23974b7b4839BB22cCF8F11Cd83e",
      };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.nonce).toBe(5);
        expect(result.data.app_id).toBe("0x97b33782AEeB23974b7b4839BB22cCF8F11Cd83e");
      }
    });

    it("should accept request without nonce/app_id (auto-generate)", () => {
      const input = {
        name: "test-app",
        instance_type: "tdx.small",
        compose_file: {
          docker_compose_file: "version: '3'\nservices:\n  app:\n    image: nginx",
        },
      };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.nonce).toBeUndefined();
        expect(result.data.app_id).toBeUndefined();
      }
    });

    it("should accept nonce as number type", () => {
      const input = {
        name: "test-app",
        compose_file: {
          docker_compose_file: "version: '3'\nservices:\n  app:\n    image: nginx",
        },
        nonce: 0,
        app_id: "0xFCd8E7d731E613c92f428501686B74C7De7Fa95C",
      };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.nonce).toBe(0);
      }
    });
  });

  describe("compose payload size limit", () => {
    const baseInput = {
      name: "test-app",
      instance_type: "tdx.small" as const,
      kms: "PHALA" as const,
    };

    it("should accept compose file within 200KB", () => {
      const result = ProvisionCvmRequestSchema.safeParse({
        ...baseInput,
        compose_file: {
          docker_compose_file: "x".repeat(100 * 1024),
        },
      });
      expect(result.success).toBe(true);
    });

    it("should reject compose file exceeding 200KB", () => {
      const result = ProvisionCvmRequestSchema.safeParse({
        ...baseInput,
        compose_file: {
          docker_compose_file: "x".repeat(MAX_COMPOSE_PAYLOAD_BYTES + 1),
        },
      });
      expect(result.success).toBe(false);
    });

    it("should reject when compose + pre_launch_script exceed 200KB combined", () => {
      const result = ProvisionCvmRequestSchema.safeParse({
        ...baseInput,
        compose_file: {
          docker_compose_file: "x".repeat(150 * 1024),
          pre_launch_script: "y".repeat(60 * 1024),
        },
      });
      expect(result.success).toBe(false);
    });

    it("should accept when compose + pre_launch_script are within 200KB combined", () => {
      const result = ProvisionCvmRequestSchema.safeParse({
        ...baseInput,
        compose_file: {
          docker_compose_file: "x".repeat(100 * 1024),
          pre_launch_script: "y".repeat(90 * 1024),
        },
      });
      expect(result.success).toBe(true);
    });
  });

  describe("backward compatibility", () => {
    it("should still accept traditional requests without nonce fields", () => {
      const input = {
        name: "test-app",
        instance_type: "tdx.small",
        compose_file: {
          docker_compose_file: "version: '3'\nservices:\n  app:\n    image: nginx",
        },
        node: "usw5",
        region: "us-east",
      };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it("should preserve CVM resource matching v2 fields", () => {
      const input = {
        name: "test-app",
        instance_type: "tdx.small",
        compose_file: {
          docker_compose_file:
            "version: '3'\nservices:\n  app:\n    image: nginx",
        },
        kms: "BASE",
        kms_contract: "0xbase",
        kms_contract_id: "contract_1",
        key_provider_mode: "local",
        skip_gateway: true,
      };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.kms_contract).toBe("0xbase");
        expect(result.data.kms_contract_id).toBe("contract_1");
        expect(result.data.key_provider_mode).toBe("local");
        expect(result.data.skip_gateway).toBe(true);
      }
    });
  });

  describe("smart default for instance_type", () => {
    const baseInput = {
      name: "test-app",
      compose_file: {
        docker_compose_file: "version: '3'\nservices:\n  app:\n    image: nginx",
      },
    };

    it("should default to tdx.small when no resource params specified", () => {
      const result = ProvisionCvmRequestSchema.safeParse(baseInput);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instance_type).toBe("tdx.small");
        expect(result.data.vcpu).toBeUndefined();
        expect(result.data.memory).toBeUndefined();
      }
    });

    it("should NOT set default instance_type when vcpu is specified", () => {
      const input = { ...baseInput, vcpu: 4 };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instance_type).toBeUndefined();
        expect(result.data.vcpu).toBe(4);
      }
    });

    it("should NOT set default instance_type when memory is specified", () => {
      const input = { ...baseInput, memory: 8192 };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instance_type).toBeUndefined();
        expect(result.data.memory).toBe(8192);
      }
    });

    it("should NOT set default instance_type when both vcpu and memory are specified", () => {
      const input = { ...baseInput, vcpu: 4, memory: 8192 };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instance_type).toBeUndefined();
        expect(result.data.vcpu).toBe(4);
        expect(result.data.memory).toBe(8192);
      }
    });

    it("should use explicit instance_type when specified", () => {
      const input = { ...baseInput, instance_type: "tdx.large" };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instance_type).toBe("tdx.large");
      }
    });

    it("should use explicit instance_type even when vcpu/memory are also specified", () => {
      const input = { ...baseInput, instance_type: "tdx.medium", vcpu: 4, memory: 8192 };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.instance_type).toBe("tdx.medium");
        expect(result.data.vcpu).toBe(4);
        expect(result.data.memory).toBe(8192);
      }
    });
  });

  describe("compose_file passthrough", () => {
    // compose_file must forward unknown keys so newer backend fields
    // (local_key_provider_enabled, port_policy, ...) reach the server
    // without requiring a schema bump on every client.
    it("preserves unknown keys on compose_file", () => {
      const input = {
        name: "test-app",
        instance_type: "tdx.small",
        compose_file: {
          docker_compose_file: "version: '3'\nservices:\n  app:\n    image: nginx",
          local_key_provider_enabled: true,
          port_policy: {
            ports: [{ port: 8080, pp: true }],
            restrict_mode: true,
          },
        },
      };

      const result = ProvisionCvmRequestSchema.safeParse(input);

      expect(result.success).toBe(true);
      if (result.success) {
        const composeFile = result.data.compose_file;
        assert.isDefined(composeFile);
        expect(composeFile.local_key_provider_enabled).toBe(true);
        expect(composeFile.port_policy).toEqual({
          ports: [{ port: 8080, pp: true }],
          restrict_mode: true,
        });
      }
    });
  });

  describe("kms contract slug", () => {
    const baseInput = {
      name: "test-app",
      compose_file: { docker_compose_file: "services: {}" },
    };

    it.each(["phala", "eth", "fast-eth", "base"])(
      "accepts KMS contract slug %s in kms field",
      (kms) => {
        const result = ProvisionCvmRequestSchema.safeParse({
          ...baseInput,
          kms,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data.kms).toBe(kms);
        }
      },
    );

    it("rejects empty kms string", () => {
      const result = ProvisionCvmRequestSchema.safeParse({
        ...baseInput,
        kms: "",
      });
      expect(result.success).toBe(false);
    });
  });
});

describe("provisionCvm (wire-level)", () => {
  let mockClient: Client;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  const baseRequest = {
    name: "test-app",
    instance_type: "tdx.small",
    compose_file: {
      docker_compose_file: "services: {}",
    },
  } as const;

  // Minimal response satisfying ProvisionCvmSchema.
  const mockResponse = { compose_hash: "0xabc", token: "prepare-token" };

  function getRequestBody(): Record<string, unknown> {
    const calls = vi.mocked(mockClient.post).mock.calls;
    expect(calls).toHaveLength(1);
    assert.isDefined(calls[0]);
    const [path, body] = calls[0];
    expect(path).toBe("/cvms");
    assert(body && typeof body === "object" && "name" in body);
    return body;
  }

  beforeEach(() => {
    mockClient = createClient({ apiKey: "test-api-key" });
    vi.spyOn(mockClient, "post").mockResolvedValue(mockResponse);
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("preserves an explicit empty pre-launch script in the request body", async () => {
    await provisionCvm(mockClient, {
      ...baseRequest,
      compose_file: {
        ...baseRequest.compose_file,
        pre_launch_script: "",
      },
    });

    const body = getRequestBody();
    expect(body.compose_file).toEqual({
      ...baseRequest.compose_file,
      name: "",
      pre_launch_script: "",
    });
  });

  it("forwards the physical node name and returns the prepare token", async () => {
    const result = await provisionCvm(mockClient, { ...baseRequest, node: "usw5" });
    expect(getRequestBody().node).toBe("usw5");
    expect(result.token).toBe("prepare-token");
  });

  it("rejects a mistyped GPU rental option before fetching and accepts empty options", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(mockResponse));
    vi.stubGlobal("fetch", fetch);
    const client = createClient({ baseURL: "https://api.test.com/api/v1" });
    try {
      const gpuRental = { auto_renew: false, committment_days: 30 };
      await expect(
        provisionCvm(client, { ...baseRequest, gpu_rental: gpuRental }),
      ).rejects.toMatchObject({
        issues: [{ code: "unrecognized_keys", keys: ["committment_days"], path: ["gpu_rental"] }],
      });
      expect(fetch).not.toHaveBeenCalled();

      await expect(provisionCvm(client, { ...baseRequest, gpu_rental: {} })).resolves.toEqual(
        mockResponse,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      assert.isDefined(fetch.mock.calls[0]);
      const [, init] = fetch.mock.calls[0];
      expect(JSON.parse(String(init?.body)).gpu_rental).toEqual({});
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["node_id", "teepod_id"])("rejects legacy %s even with passthrough", async (key) => {
    await expect(provisionCvm(mockClient, { ...baseRequest, [key]: "old-id" })).rejects.toThrow();
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it("rejects an empty physical node name", () => {
    expect(ProvisionCvmRequestSchema.safeParse({ ...baseRequest, node: "" }).success).toBe(false);
  });

  it("rejects a prepare response without a token", async () => {
    vi.mocked(mockClient.post).mockResolvedValueOnce({ compose_hash: "0xabc" });
    await expect(provisionCvm(mockClient, baseRequest)).rejects.toThrow();
  });

  it("sends compose_file_raw instead of compose_file", async () => {
    const raw = JSON.stringify({ name: "raw", runner: "bash", bash_script: "echo hi" });
    await provisionCvm(mockClient, {
      name: "test-app",
      instance_type: "tdx.small",
      compose_file_raw: raw,
    });

    const body = getRequestBody();
    expect(body.compose_file_raw).toBe(raw);
    expect("compose_file" in body).toBe(false);
  });

  it("keeps compose_file.init_script in the provision body", async () => {
    await provisionCvm(mockClient, {
      name: "test-app",
      instance_type: "tdx.small",
      compose_file: {
        docker_compose_file: "services: {}",
        init_script: ["echo one", "echo two"],
      },
    });

    const composeFile = getRequestBody().compose_file;
    assert(composeFile && typeof composeFile === "object" && "init_script" in composeFile);
    expect(composeFile.init_script).toEqual(["echo one", "echo two"]);
  });

  it("sends the create-time compose and app fields", async () => {
    await provisionCvm(mockClient, {
      name: "test-app",
      instance_type: "tdx.small",
      compose_file: {
        docker_compose_file: "services: {}",
        runner: "nerdctl-compose",
        snapshotter: "stargz",
        event_log_version: 2,
        requirements: { ephemeral_data_disk: true, health_check: false },
      },
      init_scripts: ["docker_cleanup", "env_merge"],
      generate_launch_token: true,
      annotations: { memory_tier: "fast" },
    });

    const body = getRequestBody();
    expect(body.compose_file).toEqual({
      name: "",
      docker_compose_file: "services: {}",
      runner: "nerdctl-compose",
      snapshotter: "stargz",
      event_log_version: 2,
      requirements: { ephemeral_data_disk: true, health_check: false },
    });
    expect(body.init_scripts).toEqual(["docker_cleanup", "env_merge"]);
    expect(body.generate_launch_token).toBe(true);
    expect(body.annotations).toEqual({ memory_tier: "fast" });
  });

  it("sends an init script name it does not know without rejecting it", async () => {
    await provisionCvm(mockClient, {
      name: "test-app",
      instance_type: "tdx.small",
      compose_file: { docker_compose_file: "services: {}" },
      init_scripts: ["future_script"],
    });

    expect(getRequestBody().init_scripts).toEqual(["future_script"]);
  });

  it("sends the nullable compose fields as null", async () => {
    const nulls = {
      bash_script: null,
      requirements: null,
      storage_discard: null,
      event_log_version: null,
      snapshotter: null,
      verity_volumes: null,
    };
    await provisionCvm(mockClient, {
      ...baseRequest,
      compose_file: { ...baseRequest.compose_file, ...nulls },
    });

    expect(getRequestBody().compose_file).toEqual({
      ...baseRequest.compose_file,
      name: "",
      ...nulls,
    });
  });

  it("does not warn when neither id is provided", async () => {
    await provisionCvm(mockClient, baseRequest);

    const body = getRequestBody();
    expect("node_id" in body).toBe(false);
    expect("teepod_id" in body).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
