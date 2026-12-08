import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "../../client";
import {
  cancelAppLaunchTokenChange,
  getAppLaunchTokenStatus,
  setAppLaunchToken,
  stageAppLaunchToken,
} from "./app_launch_token";

describe("app launch token", () => {
  const response = { launch_token: "t".repeat(32), launch_token_hash: "a".repeat(64) };
  const status = {
    state: "changing",
    change_target: "token",
    target_hash: "b".repeat(64),
    cvm_total: 1,
    cvm_applied: 0,
    cvms: [
      {
        vm_uuid: "u1",
        name: "web",
        requires_token: false,
        at_target: false,
        has_staged_change: true,
        launch_token_hash: null,
        staged_launch_token_hash: "b".repeat(64),
      },
    ],
  };
  let mockClient: Client;

  beforeEach(() => {
    mockClient = {
      get: vi.fn().mockResolvedValue(status),
      post: vi.fn().mockResolvedValue(response),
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

  it("reads the status with GET /apps/{app_id}/launch-token", async () => {
    const result = await getAppLaunchTokenStatus(mockClient, { appId: "abc123" });
    expect(mockClient.get).toHaveBeenCalledWith("/apps/abc123/launch-token");
    expect(result.state).toBe("changing");
    expect(result.cvms[0]?.has_staged_change).toBe(true);
  });

  it("stages with the dry-run flag defaulting to false", async () => {
    vi.mocked(mockClient.post).mockResolvedValue({ target_hash: null, dry_run: false, cvms: [] });
    await stageAppLaunchToken(mockClient, { appId: "abc123", target: "none" });
    expect(mockClient.post).toHaveBeenCalledWith("/apps/abc123/launch-token/stage", {
      target: "none",
      dry_run: false,
    });
    await stageAppLaunchToken(mockClient, { appId: "abc123", target: "newest", dryRun: true });
    expect(mockClient.post).toHaveBeenLastCalledWith("/apps/abc123/launch-token/stage", {
      target: "newest",
      dry_run: true,
    });
  });

  it("keeps the diff of a staged CVM", async () => {
    vi.mocked(mockClient.post).mockResolvedValue({
      target_hash: "b".repeat(64),
      dry_run: true,
      cvms: [
        {
          vm_uuid: "u1",
          name: "web",
          status: "preview",
          current_compose_hash: "c",
          preview_compose_hash: "d",
          needs_onchain_registration: false,
          diff: "--- a\n+++ b\n",
        },
      ],
    });
    const result = await stageAppLaunchToken(mockClient, {
      appId: "abc123",
      target: "newest",
      dryRun: true,
    });
    expect(result.cvms[0]?.diff).toBe("--- a\n+++ b\n");
  });

  it("cancels the staged change with POST /apps/{app_id}/launch-token/cancel", async () => {
    vi.mocked(mockClient.post).mockResolvedValue(undefined);
    await cancelAppLaunchTokenChange(mockClient, { appId: "abc123" });
    expect(mockClient.post).toHaveBeenCalledWith("/apps/abc123/launch-token/cancel", {});
  });
});
