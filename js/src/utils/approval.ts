import type { Client } from "../client";
import type { ApiVersion } from "../types/client";
import { PhalaCloudError, ResourceError } from "./errors";

export interface ApprovalRequiredInfo {
  approval_id: string;
  approval_url: string;
  poll_url: string;
  expires_at: string;
}

export interface WithApprovalRetryOptions {
  pollIntervalMs?: number;
  timeoutMs?: number;
  onApprovalRequired?: (info: ApprovalRequiredInfo) => void | Promise<void>;
}

function readDetailMap(details: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!Array.isArray(details)) return result;
  for (const item of details) {
    if (item && typeof item === "object") {
      const field = (item as { field?: unknown }).field;
      const value = (item as { value?: unknown }).value;
      if (typeof field === "string" && typeof value === "string") {
        result[field] = value;
      }
    }
  }
  return result;
}

export function extractApprovalRequiredInfo(error: unknown): ApprovalRequiredInfo | null {
  if (!(error instanceof PhalaCloudError) || error.status !== 428) {
    return null;
  }

  const dataRecord =
    error.data && typeof error.data === "object"
      ? (error.data as Record<string, unknown>)
      : undefined;
  const errorCode =
    error instanceof ResourceError
      ? error.errorCode
      : typeof dataRecord?.error_code === "string"
        ? dataRecord.error_code
        : undefined;

  if (errorCode !== "ERR-06-019") {
    return null;
  }

  const rawDetails = error instanceof ResourceError ? error.structuredDetails : dataRecord?.details;
  const detailMap = readDetailMap(rawDetails);
  if (!detailMap.approval_id || !detailMap.approval_url) {
    return null;
  }

  return {
    approval_id: detailMap.approval_id,
    approval_url: detailMap.approval_url,
    poll_url:
      detailMap.poll_url || `/approvals/${encodeURIComponent(detailMap.approval_id)}/status`,
    expires_at: detailMap.expires_at || "",
  };
}

export function isApprovalRequiredError(error: unknown): boolean {
  return extractApprovalRequiredInfo(error) !== null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withApprovalRetry<T, V extends ApiVersion = ApiVersion>(
  client: Client<V>,
  fn: (ctx: { approvalId?: string; headers?: Record<string, string> }) => Promise<T>,
  options: WithApprovalRetryOptions = {},
): Promise<T> {
  try {
    return await fn({});
  } catch (error) {
    const info = extractApprovalRequiredInfo(error);
    if (!info) {
      throw error;
    }

    await options.onApprovalRequired?.(info);

    const pollIntervalMs = options.pollIntervalMs ?? 2000;
    const timeoutMs = options.timeoutMs ?? 300_000;
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const status = await client.get<{ id: string; status: string; expires_at: string }>(
        `/approvals/${encodeURIComponent(info.approval_id)}/status`,
      );
      if (status.status === "approved") {
        break;
      }
      if (
        status.status === "denied" ||
        status.status === "expired" ||
        status.status === "cancelled"
      ) {
        throw new Error(`Approval request ${info.approval_id} was ${status.status}`);
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for approval ${info.approval_id}`);
      }
      await sleep(pollIntervalMs);
    }

    return await fn({
      approvalId: info.approval_id,
      headers: { "X-Phala-Approval": info.approval_id },
    });
  }
}
