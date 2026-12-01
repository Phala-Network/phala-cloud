import { describe, expect, it } from "vitest";
import { VMV20260121Schema, VMV20260522Schema } from "./cvm_info";

const vmFixture = {
  id: "cvm_ykL5lbAn",
  name: "my-cvm",
  status: "running",
  teepod_id: 1,
  app_id: "app_ykL5lbAn",
  vm_uuid: "550e8400-e29b-41d4-a716-446655440000",
  instance_id: "inst_ykL5lbAn",
  vcpu: 2,
  memory: 4096,
  disk_size: 40,
  created_at: "2026-05-22T00:00:00Z",
  encrypted_env_pubkey: null,
};

describe("VM manifest_version", () => {
  it("preserves a string manifest_version (dstack 0.6.0+)", () => {
    const result = VMV20260522Schema.safeParse({ ...vmFixture, manifest_version: "3" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.manifest_version).toBe("3");
    }
  });

  it("preserves a numeric manifest_version (legacy)", () => {
    const result = VMV20260522Schema.safeParse({ ...vmFixture, manifest_version: 2 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.manifest_version).toBe(2);
    }
  });

  it("allows manifest_version to be absent or null", () => {
    const resultOmitted = VMV20260522Schema.safeParse(vmFixture);
    expect(resultOmitted.success).toBe(true);
    if (resultOmitted.success) {
      expect(resultOmitted.data.manifest_version).toBeUndefined();
    }

    const resultNull = VMV20260522Schema.safeParse({ ...vmFixture, manifest_version: null });
    expect(resultNull.success).toBe(true);
    if (resultNull.success) {
      expect(resultNull.data.manifest_version).toBeNull();
    }
  });

  it("preserves a string manifest_version in VMV20260121Schema too", () => {
    const result = VMV20260121Schema.safeParse({
      ...vmFixture,
      id: 123,
      manifest_version: "3",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.manifest_version).toBe("3");
    }
  });
});
