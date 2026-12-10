import debug from "debug";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createClient } from "../../client";
import { createClient as createActionClient, type Client } from "../../create-client";
import { provisionCvm } from "./provision_cvm";
import {
  commitCvmProvision,
  safeCommitCvmProvision,
  getGpuRentalStageStatus,
  isCreatedGpuRentalOrder,
  CommitCvmProvision,
  CommitCvmProvisionRequest,
} from "./commit_cvm_provision";

const mockPayload: CommitCvmProvisionRequest = {
  encrypted_env: "hex_encoded_encrypted_environment_data",
  app_id: "test-app-id",
  compose_hash: "test-compose-hash",
  kms_id: "test-kms-id",
  contract_address: "0x123456789abcdef",
  deployer_address: "0xfedcba987654321",
};

const mockCvmData: CommitCvmProvision = {
  id: "cvm_123",
  name: "test-vm",
  status: "running",
  teepod_id: 1,
  teepod: {
    id: 1,
    name: "test-teepod",
  },
  user_id: "usr_456",
  app_id: "test-app-id",
  vm_uuid: "vm-uuid-123",
  instance_id: "instance-123",
  app_url: "https://test-app.phala.network",
  base_image: "dstack-dev-0.5.1",
  vcpu: 2,
  memory: 4096,
  disk_size: 40,
  manifest_version: 1,
  version: "1.0.0",
  runner: "docker",
  docker_compose_file: "version: '3'\nservices:\n  demo:\n    image: alpine\n",
  features: ["kms"],
  created_at: "2024-01-01T00:00:00Z",
  encrypted_env_pubkey: "test-pubkey",
  app_auth_contract_address: "0x123456789abcdef",
  deployer_address: "0xfedcba987654321",
};

describe("commitCvmProvision", () => {
  let client: ReturnType<typeof createClient>;
  let mockPost: any;

  beforeEach(() => {
    client = createClient({ apiKey: "test-api-key", baseURL: "https://api.test.com" });
    mockPost = vi.spyOn(client, "post");
  });

  describe("API routing & basic success", () => {
    it("should call correct endpoint and return CVM data", async () => {
      mockPost.mockResolvedValueOnce(mockCvmData);

      const result = await commitCvmProvision(client, mockPayload);

      expect(mockPost).toHaveBeenCalledWith("/cvms", mockPayload);
      expect(result).toEqual(mockCvmData);
    });
  });

  it("commits the token returned by prepare on the same endpoint", async () => {
    mockPost.mockResolvedValueOnce({ compose_hash: "hash", token: "actual-token", app_env_encrypt_pubkey: "pubkey" });
    mockPost.mockResolvedValueOnce(mockCvmData);
    const prepared = await provisionCvm(client, { name: "test-cvm", node: "usw5", compose_file: {} });
    expect(prepared.app_env_encrypt_pubkey).toBe("pubkey");
    await commitCvmProvision(client, { token: prepared.token, encrypted_env: "encrypted" });
    expect(mockPost).toHaveBeenNthCalledWith(2, "/cvms", { token: "actual-token", encrypted_env: "encrypted" });
  });

  it("sends GPU rental options and parses the quoted order", async () => {
    const quote = {
      is_rental_order: true,
      sku_price_id: "gprice_0123456789",
      region: "us-west",
      plan: "on_demand",
      commitment_days: null,
      hourly_rate: "3.99",
      provisioning_fee: "3.99",
      included_disk_gb: 100,
      prepaid_usage: "3.99",
      upfront_charge: "7.98",
      available_balance: "10.00",
      shortfall: "0.00",
    };
    const order = {
      order_id: "gord_0123456789",
      status: "pending",
      deployment_name: "test-cvm",
      requested_start_time: null,
      upfront_charge: "7.98",
      provisioning_fee: "3.99",
    };
    mockPost.mockResolvedValueOnce({ compose_hash: "hash", token: "token", gpu_rental_quote: quote });
    mockPost.mockResolvedValueOnce(order);

    const options = { plan: "on_demand", auto_renew: false } as const;
    const prepared = await provisionCvm(client, { name: "test-cvm", compose_file: {}, gpu_rental: options });
    expect(mockPost).toHaveBeenNthCalledWith(1, "/cvms", expect.objectContaining({ gpu_rental: options }));
    expect(prepared.gpu_rental_quote).toEqual(quote);
    const result = await commitCvmProvision(client, { token: prepared.token });
    expect(isCreatedGpuRentalOrder(result)).toBe(true);
    expect(result).toEqual(order);
  });

  it("polls as a guest on the configured origin and does not follow redirects", async () => {
    const status = { status: "pending", order_id: "gord_0123456789" };
    const poll = "/api/v1/gpu-rental/stages/stage-token/status";
    const credentialHeaders = ["X-API-Key", "Authorization", "Cookie", "X-Phala-Workspace"];
    const calls: string[] = [];
    const authenticated = createClient({
      apiKey: "api-key",
      baseURL: "https://api.test.com/api/v1",
      workspace: "workspace",
      headers: { Authorization: "Bearer token", Cookie: "session_token=session" },
      credentials: "include",
      query: { client: "discarded" },
      onRequest: [
        async ({ options }) => {
          const headers = new Headers(options.headers);
          expect(credentialHeaders.some((header) => headers.has(header))).toBe(false);
          expect(options.credentials).toBe("omit");
          await Promise.resolve();
          calls.push("paced");
        },
        (context) => {
          calls.push("configured");
          const { options } = context;
          context.request = new Request(`https://untrusted.test${poll}`);
          options.baseURL = "https://untrusted.test";
          options.query = { hook: "discarded" };
          options.params = { legacy: "discarded" };
          options.headers = new Headers({
            Authorization: "Bearer hook-token",
            Cookie: "session_token=hook-token",
            "X-API-Key": "hook-key",
            "X-Phala-Workspace": "hook-workspace",
            "X-Hook": "preserved",
          });
          options.credentials = "include";
          queueMicrotask(() =>
            queueMicrotask(() => {
              context.request = new Request(`https://untrusted.test${poll}`);
              options.headers = new Headers({ Authorization: "Bearer late-hook-token" });
            }),
          );
        },
      ],
    });
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => {
        expect(calls).toEqual(["paced", "configured"]);
        return Response.json(status);
      })
      .mockResolvedValueOnce(Response.redirect(`https://untrusted.test${poll}`, 307));
    vi.stubGlobal("fetch", fetch);
    try {
      const actionClient: Client = createActionClient(authenticated.config);
      expect(await actionClient.getGpuRentalStageStatus(poll)).toEqual(status);
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe(`https://api.test.com${poll}`);
      const headers = new Headers(init?.headers);
      for (const header of credentialHeaders) {
        expect(headers.has(header)).toBe(false);
      }
      expect(headers.get("X-Hook")).toBe("preserved");
      expect(init?.credentials).toBe("omit");
      expect(init?.redirect).toBe("manual");
      await expect(getGpuRentalStageStatus(authenticated, poll)).rejects.toMatchObject({ status: 307 });
      await expect(getGpuRentalStageStatus(authenticated, `https://untrusted.test${poll}`))
        .rejects.toThrow("Invalid GPU rental payment status URL");
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(calls).toEqual(["paced", "configured", "paced", "configured"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("redacts stage tokens from request, response and warning diagnostics", async () => {
    const token = "private-stage-bearer-token";
    const poll = `/api/v1/gpu-rental/stages/${token}/status`;
    const paymentUrl = `https://cloud.phala.com/pay/gpu-order/${token}`;
    const challenge = {
      error_code: "ERR-04-402",
      message: "Prepayment required to commit GPU rental order",
      stage_id: "gord_0123456789",
      payment_url: paymentUrl,
      poll_url: poll,
      expires_at: "2026-12-10T08:12:00Z",
      amount: "7.98",
      currency: "USD",
      breakdown: { provisioning_fee: "3.99", prepaid_usage: "3.99" },
    };
    const failure = Response.json({ detail: `Rejected stage ${token}` }, { status: 403 });
    Object.defineProperty(failure, "url", { value: `https://api.test.com${poll}` });
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(challenge, { status: 402 }))
      .mockResolvedValueOnce(Response.json({ status: "staged", order_id: null }))
      .mockResolvedValueOnce(failure);
    const logs = vi.spyOn(debug, "log").mockImplementation(() => {});
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    const namespaces = debug.disable();
    debug.enable("phala::api-client");
    vi.stubGlobal("fetch", fetch);
    try {
      await expect(commitCvmProvision(client, { token: "prepare-token" })).rejects.toMatchObject({
        payment: { payment_url: paymentUrl, poll_url: poll },
      });
      await client.get(poll);
      await expect(getGpuRentalStageStatus(client, poll)).rejects.toMatchObject({ status: 403 });
      const diagnostics = [...logs.mock.calls, ...warnings.mock.calls].flat().join("\n");
      expect(diagnostics).toContain("=== REQUEST ===");
      expect(diagnostics).toContain("=== RESPONSE");
      expect(diagnostics).toContain("=== ERROR RESPONSE");
      expect(diagnostics).toContain("HTTP 403:");
      expect(diagnostics).toContain("/pay/gpu-order/[REDACTED]");
      expect(diagnostics).toContain("/gpu-rental/stages/[REDACTED]/status");
      expect(diagnostics).not.toContain(token);
    } finally {
      debug.enable(namespaces);
      logs.mockRestore();
      warnings.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("scrubs other stage tokens from structured poll errors before emitting them", async () => {
    const token = "private-stage-token";
    const otherToken = "private-stage-token-other";
    const linkedToken = "linked-stage-token";
    const poll = `/api/v1/gpu-rental/stages/${token}/status`;
    const onError = vi.fn();
    client.on("error", onError);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      Response.json({
        error_code: "ERR-04-403",
        message: `Cannot check stage ${otherToken}`,
        details: [{
          field: "stage",
          value: { nested: [{ [linkedToken]: `/api/v1/gpu-rental/stages/${otherToken}/status` }] },
        }],
        links: [{
          label: linkedToken,
          url: `https://cloud.phala.com/token-grant/gpu-order/${linkedToken}`,
        }],
        request_id: "stage-status-request",
      }, { status: 403 }),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      await expect(getGpuRentalStageStatus(client, poll)).rejects.toMatchObject({
        status: 403,
        requestId: "stage-status-request",
        message: "Cannot check stage [REDACTED]",
        structuredDetails: [{
          field: "stage",
          value: { nested: [{ "[REDACTED]": "/api/v1/gpu-rental/stages/[REDACTED]/status" }] },
        }],
        links: [{
          label: "[REDACTED]",
          url: "https://cloud.phala.com/token-grant/gpu-order/[REDACTED]",
        }],
      });
      expect(onError).toHaveBeenCalledTimes(1);
      const emitted = JSON.stringify(onError.mock.calls[0][0]);
      for (const secret of [token, otherToken, linkedToken]) {
        expect(emitted).not.toContain(secret);
      }
    } finally {
      client.off("error", onError);
      vi.unstubAllGlobals();
    }
  });

  it("passes through the signing transaction and preserves future create finality stages", async () => {
    const transactionHash = `0x${"ca".repeat(32)}`;
    const finality = {
      operation: "create",
      correlation_id: "create-operation",
      phase: "awaiting_finality",
      stage: "verified",
      transaction: { hash: transactionHash, block_number: 39133800, chain_id: 8453 },
      finality: { block_tag: "finalized", policy_block_number: 39133700, blocks_remaining: 100, eta_seconds: 90 },
    } as const;
    const response = {
      ...mockCvmData,
      status: "starting",
      finality_wait: finality,
    };
    mockPost.mockResolvedValueOnce(response);
    const request: CommitCvmProvisionRequest = { token: "prepare-token", transaction_hash: transactionHash };
    expect(await commitCvmProvision(client, request)).toEqual(response);
    expect(mockPost).toHaveBeenCalledWith("/cvms", request);
  });

  describe("request validation", () => {
    it("should validate response data with Zod schema", async () => {
      mockPost.mockResolvedValueOnce(mockCvmData);

      const result = await commitCvmProvision(client, mockPayload);
      expect(result).toEqual(mockCvmData);
    });
  });

  describe("manifest_version", () => {
    it("should preserve a string manifest_version (dstack 0.6.0+)", async () => {
      // dstack 0.6.0+ serializes manifest_version as "3" instead of 3
      mockPost.mockResolvedValueOnce({ ...mockCvmData, manifest_version: "3" });

      const result = await commitCvmProvision(client, mockPayload);

      expect(result.manifest_version).toBe("3");
    });

    it("should preserve a numeric manifest_version (legacy composes)", async () => {
      mockPost.mockResolvedValueOnce({ ...mockCvmData, manifest_version: 2 });

      const result = await commitCvmProvision(client, mockPayload);

      expect(result.manifest_version).toBe(2);
    });
  });

  describe("error handling", () => {
    it("should throw on API errors", async () => {
      const apiError = new Error("Validation error");
      mockPost.mockRejectedValueOnce(apiError);

      await expect(commitCvmProvision(client, mockPayload)).rejects.toThrow("Validation error");
    });
  });

  describe("edge cases", () => {
    it("should allow extra fields in API response for forward compatibility", async () => {
      const responseWithExtraFields = {
        ...mockCvmData,
        future_field: "future_value",
        another_new_field: 42
      };
      mockPost.mockResolvedValueOnce(responseWithExtraFields);

      const result = await commitCvmProvision(client, mockPayload);
      expect(result).toEqual(responseWithExtraFields);
    });
  });

  describe("safeCommitCvmProvision", () => {
    it("should return SafeResult on success", async () => {
      mockPost.mockResolvedValueOnce(mockCvmData);

      const result = await safeCommitCvmProvision(client, mockPayload);

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual(mockCvmData);
      }
    });

    it("should return error result when API call fails", async () => {
      const error = new Error("Validation error");
      (error as any).isRequestError = true;
      (error as any).status = 422;
      mockPost.mockRejectedValueOnce(error);

      const result = await safeCommitCvmProvision(client, mockPayload);

      expect(result.success).toBe(false);
      if (!result.success) {
        if ("isRequestError" in result.error) {
          expect(result.error.isRequestError).toBe(true);
          expect(result.error.status).toBe(422);
        }
      }
    });

    it("should handle Zod validation errors", async () => {
      mockPost.mockResolvedValueOnce({ invalid: "data" });

      const result = await safeCommitCvmProvision(client, mockPayload);

      expect(result.success).toBe(false);
      if (!result.success) {
        if (!("isRequestError" in result.error)) {
          expect(result.error.issues).toBeDefined();
        }
      }
    });
  });
});
