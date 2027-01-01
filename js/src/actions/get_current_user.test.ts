import { createServer } from "node:http";
import { assert, describe, it, expect, expectTypeOf, vi, beforeEach, onTestFinished } from "vitest";
import { ZodError } from "zod";
import { createClient, type CurrentUserV20270125 } from "../index";
import { Client } from "../client";
import { RequestError } from "../utils/errors";
import {
  getCurrentUser,
  safeGetCurrentUser,
  type AuthResponse,
  type CurrentUser,
  CurrentUserSchema,
} from "./get_current_user";

// Mock v20260121 three-layer response
const mockAuthResponse: AuthResponse = {
  user: {
    username: "testuser",
    email: "testuser@phala.network",
    role: "user",
    avatar: "/default-avatar.png",
    email_verified: true,
    totp_enabled: false,
    has_backup_codes: false,
    flag_has_password: true,
  },
  workspace: {
    id: "ws-abc123",
    name: "Test Team",
    slug: "test-team",
    tier: "PRO",
    role: "OWNER",
  },
  credits: {
    balance: 1000,
    granted_balance: 500,
    is_post_paid: false,
    outstanding_amount: null,
  },
};

// Mock v20251028 flat response
const mockLegacyResponse: CurrentUser = {
  username: "testuser",
  email: "testuser@phala.network",
  credits: 1000,
  granted_credits: 500,
  avatar: "/default-avatar.png",
  team_name: "Test Team",
  team_tier: "PRO",
};

it("requests identity without credits only on the explicit identity release", async () => {
  const { user, workspace } = mockAuthResponse;
  const identity = { user, workspace, features: [], principal_type: "service_account" };
  const versions: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/auth/me") {
      response.writeHead(404).end();
      return;
    }
    const version = request.headersDistinct["x-phala-version"]?.[0];
    versions.push(version);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(version === "2027-01-25" ? identity : mockAuthResponse));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  const client = createClient({ baseURL: `http://127.0.0.1:${address.port}` });
  const preview = client.withVersion("2027-01-25");
  const data = await preview.getCurrentUser();
  expectTypeOf(data).toEqualTypeOf<CurrentUserV20270125>();
  expect(data).toStrictEqual(identity);
  const current = await client.getCurrentUser();
  expectTypeOf(current).toEqualTypeOf<AuthResponse>();
  expect(current).toStrictEqual(mockAuthResponse);
  const previous = await preview.withVersion("2026-11-11").getCurrentUser();
  expectTypeOf(previous).toEqualTypeOf<AuthResponse>();
  expect(previous).toStrictEqual(mockAuthResponse);
  expect(versions).toEqual(["2027-01-25", "2026-12-25", "2026-11-11"]);
});

describe("getCurrentUser", () => {
  let mockClient: Client<"2026-01-21">;

  beforeEach(() => {
    vi.clearAllMocks();
    mockClient = new Client({ apiKey: "test", version: "2026-01-21" });
  });

  describe("v20260121 (default) - three-layer response", () => {
    it.each([{ credits: null }, { credits: undefined }, {}])(
      "preserves nullish or omitted credits: %o",
      async (fields) => {
        const { user, workspace } = mockAuthResponse;
        const response = { user, workspace, ...fields };
        vi.spyOn(mockClient, "get").mockResolvedValue(response);
        expect(await getCurrentUser(mockClient)).toStrictEqual(response);
        expect(await safeGetCurrentUser(mockClient)).toStrictEqual({
          success: true,
          data: response,
        });
      },
    );

    it("should call correct endpoint and return auth response", async () => {
      vi.spyOn(mockClient, "get").mockResolvedValue(mockAuthResponse);

      const result = await getCurrentUser(mockClient);

      expect(mockClient.get).toHaveBeenCalledWith("/auth/me");
      expect(result).toEqual(mockAuthResponse);
      expect(result.user.username).toBe("testuser");
      expect(result.workspace.name).toBe("Test Team");
      expect(result.credits?.balance).toBe(1000);
    });

    it("should validate response data with zod schema", async () => {
      const invalidData = {
        user: {
          username: "testuser",
          // missing required fields
        },
      };

      vi.spyOn(mockClient, "get").mockResolvedValue(invalidData);

      await expect(getCurrentUser(mockClient)).rejects.toThrow();
    });

    it("should allow extra fields in API response for forward compatibility", async () => {
      const responseWithExtraFields = {
        ...mockAuthResponse,
        new_feature: "some_value",
        user: {
          ...mockAuthResponse.user,
          some_future_field: true,
        },
      };

      vi.spyOn(mockClient, "get").mockResolvedValue(responseWithExtraFields);

      const result = await getCurrentUser(mockClient);

      expect(result.user.username).toBe(mockAuthResponse.user.username);
      expect(result.workspace.name).toBe(mockAuthResponse.workspace.name);
      expect(result.credits?.balance).toBe(mockAuthResponse.credits?.balance);

      // Should also include the extra fields (due to passthrough())
      expect(result.new_feature).toBe("some_value");
    });
  });

  describe("v20251028 (legacy) - flat response", () => {
    let legacyClient: Client<"2025-10-28">;

    beforeEach(() => {
      legacyClient = new Client({ apiKey: "test", version: "2025-10-28" });
    });

    it("should use CurrentUserSchema for v20251028 client", async () => {
      vi.spyOn(legacyClient, "get").mockResolvedValue(mockLegacyResponse);

      const result = await getCurrentUser(legacyClient);

      expect(legacyClient.get).toHaveBeenCalledWith("/auth/me");
      expect(result.username).toBe("testuser");
      expect(result.credits).toBe(1000);
      expect(result.team_name).toBe("Test Team");
    });

    it("should reject three-layer response when using v20251028 client", async () => {
      vi.spyOn(legacyClient, "get").mockResolvedValue(mockAuthResponse);

      // Three-layer response should fail flat schema validation
      await expect(getCurrentUser(legacyClient)).rejects.toThrow();
    });
  });

  describe("schema override", () => {
    it("should use explicit schema when provided", async () => {
      vi.spyOn(mockClient, "get").mockResolvedValue(mockLegacyResponse);

      const result = await getCurrentUser(mockClient, {
        schema: CurrentUserSchema,
      });

      expect(result.username).toBe("testuser");
      expect(result.credits).toBe(1000);
      expect(result.team_name).toBe("Test Team");
    });

    it("should return raw data when schema is false", async () => {
      const rawData = { arbitrary: "data" };
      vi.spyOn(mockClient, "get").mockResolvedValue(rawData);

      const result = await getCurrentUser(mockClient, { schema: false });

      expect(result).toEqual(rawData);
    });
  });

  describe("error handling", () => {
    it("should handle API errors", async () => {
      const apiError = new Error("API Error");
      vi.spyOn(mockClient, "get").mockRejectedValue(apiError);

      await expect(getCurrentUser(mockClient)).rejects.toThrow("API Error");
    });

    it("should handle timeout errors", async () => {
      const timeoutError = new Error("Request timed out");
      timeoutError.name = "TimeoutError";
      vi.spyOn(mockClient, "get").mockRejectedValue(timeoutError);

      await expect(getCurrentUser(mockClient)).rejects.toThrow("Request timed out");
    });

    it("should handle network errors", async () => {
      const networkError = new Error("Network error");
      networkError.name = "NetworkError";
      vi.spyOn(mockClient, "get").mockRejectedValue(networkError);

      await expect(getCurrentUser(mockClient)).rejects.toThrow("Network error");
    });
  });

  describe("safeGetCurrentUser", () => {
    it("should return SafeResult on success", async () => {
      vi.spyOn(mockClient, "get").mockResolvedValue(mockAuthResponse);

      const result = await safeGetCurrentUser(mockClient);

      expect(mockClient.get).toHaveBeenCalledWith("/auth/me");
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual(mockAuthResponse);
        expect(result.data.user.username).toBe("testuser");
        expect(result.data.workspace.name).toBe("Test Team");
        expect(result.data.credits?.balance).toBe(1000);
      }
    });

    it("should return error result on API failure", async () => {
      const apiError = new RequestError("Network Error", { status: 500 });

      vi.spyOn(mockClient, "get").mockRejectedValue(apiError);

      const result = await safeGetCurrentUser(mockClient);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toBe("Network Error");
        assert.instanceOf(result.error, RequestError);
        expect(result.error.isRequestError).toBe(true);
        expect(result.error.status).toBe(500);
      }
    });

    it("should handle zod validation errors", async () => {
      const invalidData = {
        user: { username: 123 }, // should be string
      };

      vi.spyOn(mockClient, "get").mockResolvedValue(invalidData);

      const result = await safeGetCurrentUser(mockClient);

      expect(result.success).toBe(false);
      if (!result.success) {
        assert.instanceOf(result.error, ZodError);
        expect(result.error.name).toBe("ZodError");
        expect(result.error.issues).toBeDefined();
        expect(result.error.issues.length).toBeGreaterThan(0);
      }
    });

    it("should work with v20251028 client", async () => {
      const legacyClient = new Client({ apiKey: "test", version: "2025-10-28" });
      vi.spyOn(legacyClient, "get").mockResolvedValue(mockLegacyResponse);

      const result = await safeGetCurrentUser(legacyClient);

      expect(result.success).toBe(true);
      if (result.success) {
        const data = result.data;
        expect(data.username).toBe("testuser");
        expect(data.credits).toBe(1000);
      }
    });
  });
});
