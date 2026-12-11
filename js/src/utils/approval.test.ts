import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "../create-client";
import { extractApprovalRequiredInfo, isApprovalRequiredError, withApprovalRetry } from "./approval";
import { ResourceError } from "./errors";

function makeApprovalError() {
  return new ResourceError("Approval required", {
    status: 428,
    statusText: "Precondition Required",
    errorCode: "ERR-06-019",
    structuredDetails: [
      { field: "approval_id", value: "appr_1" },
      { field: "approval_url", value: "https://cloud.phala.com/approvals/appr_1" },
      { field: "poll_url", value: "/approvals/appr_1/status" },
      { field: "expires_at", value: "2026-12-10T01:00:00Z" },
    ],
  });
}

describe("withApprovalRetry", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("extracts ERR-06-019 approval metadata", () => {
    const err = makeApprovalError();
    expect(isApprovalRequiredError(err)).toBe(true);
    expect(extractApprovalRequiredInfo(err)).toEqual({
      approval_id: "appr_1",
      approval_url: "https://cloud.phala.com/approvals/appr_1",
      poll_url: "/approvals/appr_1/status",
      expires_at: "2026-12-10T01:00:00Z",
    });
  });

  it("polls approval status and retries with X-Phala-Approval", async () => {
    let statusCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        statusCalls += 1;
        return Response.json({
          id: "appr_1",
          status: statusCalls >= 2 ? "approved" : "pending",
          expires_at: "2026-12-10T01:00:00Z",
        });
      }),
    );

    const client = createClient({ baseURL: "https://example.test", apiKey: "test" });
    const seenApprovalIds: Array<string | undefined> = [];
    const seenUrls: string[] = [];

    const result = await withApprovalRetry(
      client,
      async ({ approvalId }) => {
        seenApprovalIds.push(approvalId);
        if (!approvalId) {
          throw makeApprovalError();
        }
        return { ok: true, approvalId };
      },
      {
        pollIntervalMs: 1,
        timeoutMs: 5000,
        onApprovalRequired: (info) => {
          seenUrls.push(info.approval_url);
        },
      },
    );

    expect(result).toEqual({ ok: true, approvalId: "appr_1" });
    expect(seenApprovalIds).toEqual([undefined, "appr_1"]);
    expect(seenUrls).toEqual(["https://cloud.phala.com/approvals/appr_1"]);
  });

  it("throws when approval request is denied", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          id: "appr_1",
          status: "denied",
          expires_at: "2026-12-10T01:00:00Z",
        }),
      ),
    );
    const client = createClient({ baseURL: "https://example.test", apiKey: "test" });

    await expect(
      withApprovalRetry(
        client,
        async () => {
          throw makeApprovalError();
        },
        { pollIntervalMs: 1, timeoutMs: 5000 },
      ),
    ).rejects.toThrow("denied");
  });
});
