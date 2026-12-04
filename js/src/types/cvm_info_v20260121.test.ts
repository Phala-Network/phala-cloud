import { describe, expect, it } from "vitest";
import {
  CvmInfoDetailV20260121Schema,
  CvmInfoDetailV20260522Schema,
  CvmInfoDetailV20261111Schema,
  CvmInfoV20260121Schema,
  CvmInfoV20260522Schema,
  KmsTypeSchema,
} from "./cvm_info_v20260121";

const KMS_INFO = {
  slug: "fast-eth",
  chain_id: 8453,
  dstack_kms_address: "0x1111111111111111111111111111111111111111",
  dstack_app_address: "0x2222222222222222222222222222222222222222",
  deployer_address: "0x3333333333333333333333333333333333333333",
  rpc_endpoint: "https://mainnet.base.org",
  encrypted_env_pubkey: "-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----",
  k256_pubkey: "0x0447a19d42dd0b7e83005b72ddc045bb7a32bf3e8d4bda61a36a63f4bf6f3e4a2c",
};

const detailFixture = {
  id: "cvm-123",
  name: "my-cvm",
  status: "running",
  resource: {},
  gateway: {},
  kms_type: "base",
  kms_info: KMS_INFO,
};

describe("CvmKmsInfoV20260121 k256_pubkey", () => {
  it("keeps kms_info.k256_pubkey after CvmInfoDetailV20260121Schema.parse", () => {
    const parsed = CvmInfoDetailV20260121Schema.parse(detailFixture);
    expect(parsed.kms_info?.k256_pubkey).toBe(KMS_INFO.k256_pubkey);
    expect(parsed.kms_info?.encrypted_env_pubkey).toBe(KMS_INFO.encrypted_env_pubkey);
  });

  it("keeps kms_info.k256_pubkey after CvmInfoDetailV20260522Schema.parse", () => {
    const parsed = CvmInfoDetailV20260522Schema.parse(detailFixture);
    expect(parsed.kms_info?.k256_pubkey).toBe(KMS_INFO.k256_pubkey);
  });

  it("keeps kms_info.k256_pubkey after CvmInfoDetailV20261111Schema.parse", () => {
    const parsed = CvmInfoDetailV20261111Schema.parse({
      ...detailFixture,
      resource: { memory_in_mb: 4096 },
    });
    expect(parsed.kms_info?.k256_pubkey).toBe(KMS_INFO.k256_pubkey);
  });

  it("allows k256_pubkey to be absent or null", () => {
    const { k256_pubkey: _omitted, ...withoutK256 } = KMS_INFO;
    const parsedOmitted = CvmInfoDetailV20260121Schema.parse({
      ...detailFixture,
      kms_info: withoutK256,
    });
    expect(parsedOmitted.kms_info?.k256_pubkey).toBeUndefined();

    const parsedNull = CvmInfoDetailV20260121Schema.parse({
      ...detailFixture,
      kms_info: { ...KMS_INFO, k256_pubkey: null },
    });
    expect(parsedNull.kms_info?.k256_pubkey).toBeNull();
  });
});

describe("CvmKmsInfoV20260121 slug and open KmsTypeSchema", () => {
  it("preserves kms_info.slug across 2026-01-21, 2026-05-22, and 2026-11-11 schemas", () => {
    const fastEthFixture = {
      ...detailFixture,
      kms_type: "ethereum",
      kms_info: {
        ...KMS_INFO,
        slug: "fast-eth",
        chain_id: 1,
        custom_field: "preserved-by-passthrough",
      },
    };

    const parsedList20260121 = CvmInfoV20260121Schema.parse(fastEthFixture);
    const parsedList20260522 = CvmInfoV20260522Schema.parse(fastEthFixture);
    const parsedDetail20260121 = CvmInfoDetailV20260121Schema.parse(fastEthFixture);
    const parsedDetail20260522 = CvmInfoDetailV20260522Schema.parse(fastEthFixture);
    const parsedDetail20261111 = CvmInfoDetailV20261111Schema.parse({
      ...fastEthFixture,
      resource: { memory_in_mb: 4096 },
    });

    for (const parsed of [
      parsedList20260121,
      parsedList20260522,
      parsedDetail20260121,
      parsedDetail20260522,
      parsedDetail20261111,
    ]) {
      expect(parsed.kms_info?.slug).toBe("fast-eth");
      expect((parsed.kms_info as Record<string, unknown>)?.custom_field).toBe(
        "preserved-by-passthrough",
      );
    }
  });

  it("allows kms_info.slug to be absent or null", () => {
    const { slug: _omitted, ...withoutSlug } = KMS_INFO;
    const parsedOmitted = CvmInfoDetailV20260121Schema.parse({
      ...detailFixture,
      kms_info: withoutSlug,
    });
    expect(parsedOmitted.kms_info?.slug).toBeUndefined();

    const parsedNull = CvmInfoDetailV20260121Schema.parse({
      ...detailFixture,
      kms_info: { ...KMS_INFO, slug: null },
    });
    expect(parsedNull.kms_info?.slug).toBeNull();
  });

  it("accepts known and unknown future KMS types via openEnum", () => {
    expect(KmsTypeSchema.parse("phala")).toBe("phala");
    expect(KmsTypeSchema.parse("ethereum")).toBe("ethereum");
    expect(KmsTypeSchema.parse("base")).toBe("base");
    expect(KmsTypeSchema.parse("legacy")).toBe("legacy");
    expect(KmsTypeSchema.parse("fast-eth")).toBe("fast-eth");
    expect(KmsTypeSchema.parse("future-kms-v2")).toBe("future-kms-v2");
  });
});
