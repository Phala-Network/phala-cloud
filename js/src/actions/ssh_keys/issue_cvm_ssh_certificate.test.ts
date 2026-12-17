import { describe, expect, it, vi } from "vitest";
import type { Client } from "../../client";
import {
  CvmSshCertificateResponseSchema,
  issueCvmSshCertificate,
  safeIssueCvmSshCertificate,
} from "./issue_cvm_ssh_certificate";

describe("issueCvmSshCertificate", () => {
  const response = (principal_type: "app_id" | "instance_id") => ({
    certificate: "ssh-ed25519-cert-v01@openssh.com AAAA",
    expires_at: "2026-12-17T12:00:00Z",
    app_id: "0123456789abcdef0123456789abcdef01234567",
    principal: principal_type === "app_id" ? "0123456789abcdef0123456789abcdef01234567" : "fedcba9876543210fedcba9876543210fedcba98",
    principal_type,
    key_id: "ca-1",
  });

  it.each(["app_id", "instance_id"] as const)("posts request and parses %s principal", async (principal_type) => {
    const mockClient = { post: vi.fn().mockResolvedValue(response(principal_type)) } as unknown as Client;
    const result = await issueCvmSshCertificate(mockClient, {
      id: "cvm_123",
      public_key: "ssh-ed25519 AAAA test",
    });
    expect(mockClient.post).toHaveBeenCalledWith("/cvms/cvm_123/ssh-certificates", {
      public_key: "ssh-ed25519 AAAA test",
    });
    expect(result.principal_type).toBe(principal_type);
    expect(CvmSshCertificateResponseSchema.safeParse({ ...response(principal_type), app_id: "bad" }).success).toBe(false);
  });

  it("returns API failures from the safe action", async () => {
    const mockClient = { post: vi.fn().mockRejectedValue(new Error("forbidden")) } as unknown as Client;
    const result = await safeIssueCvmSshCertificate(mockClient, { id: "cvm_123", public_key: "ssh-ed25519 AAAA" });
    expect(result.success).toBe(false);
  });
});
