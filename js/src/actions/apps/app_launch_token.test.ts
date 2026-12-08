import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../../client";
import {
  clearAppLaunchToken,
  discardAppLaunchToken,
  getAppLaunchTokenStatus,
  promoteAppLaunchToken,
  setAppLaunchToken,
  stageAppLaunchToken,
} from "./app_launch_token";

describe("app launch token", () => {
  const response = { launch_token: "t".repeat(32), launch_token_hash: "a".repeat(64) };
  let mockClient: Client;

  beforeEach(() => {
    mockClient = {
      get: vi.fn().mockResolvedValue({ active_hash: null, pending_hash: "b".repeat(64), cvms: [] }),
      post: vi.fn().mockResolvedValue(response),
      delete: vi.fn().mockResolvedValue(undefined),
    } as unknown as Client;
  });

  it("asks Phala Cloud to generate a token when none is given", async () => {
    const result = await setAppLaunchToken(mockClient, { appId: "abc123" });
    expect(mockClient.post).toHaveBeenCalledWith("/apps/abc123/launch-token", {});
    expect(result).toEqual(response);
  });

  it("sends a caller-supplied token", async () => {
    await setAppLaunchToken(mockClient, { appId: "abc123", launchToken: "t".repeat(32) });
    expect(mockClient.post).toHaveBeenCalledWith("/apps/abc123/launch-token", {
      launch_token: "t".repeat(32),
    });
  });

  it("clears the token with DELETE /apps/{app_id}/launch-token", async () => {
    await clearAppLaunchToken(mockClient, { appId: "abc123" });
    expect(mockClient.delete).toHaveBeenCalledWith("/apps/abc123/launch-token");
  });

  it("reads the status with GET /apps/{app_id}/launch-token", async () => {
    const result = await getAppLaunchTokenStatus(mockClient, { appId: "abc123" });
    expect(mockClient.get).toHaveBeenCalledWith("/apps/abc123/launch-token");
    expect(result.pending_hash).toBe("b".repeat(64));
  });

  it("stages with the dry-run flag defaulting to false", async () => {
    vi.mocked(mockClient.post).mockResolvedValue({ target_hash: null, dry_run: false, cvms: [] });
    await stageAppLaunchToken(mockClient, { appId: "abc123", target: "none" });
    expect(mockClient.post).toHaveBeenCalledWith("/apps/abc123/launch-token/stage", {
      target: "none",
      dry_run: false,
    });
    await stageAppLaunchToken(mockClient, { appId: "abc123", target: "pending", dryRun: true });
    expect(mockClient.post).toHaveBeenLastCalledWith("/apps/abc123/launch-token/stage", {
      target: "pending",
      dry_run: true,
    });
  });

  it("promotes the pending token", async () => {
    vi.mocked(mockClient.post).mockResolvedValue({ active_hash: "b".repeat(64), pending_hash: null });
    const result = await promoteAppLaunchToken(mockClient, { appId: "abc123" });
    expect(mockClient.post).toHaveBeenCalledWith("/apps/abc123/launch-token/promote", {});
    expect(result.active_hash).toBe("b".repeat(64));
  });

  it("discards the pending token with DELETE /apps/{app_id}/launch-token/pending", async () => {
    await discardAppLaunchToken(mockClient, { appId: "abc123" });
    expect(mockClient.delete).toHaveBeenCalledWith("/apps/abc123/launch-token/pending");
  });
});
