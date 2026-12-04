import { describe, it, expect, vi, beforeEach } from "vitest";
import { createClient } from "../../client";
import { getKmsOnChainDetail, safeGetKmsOnChainDetail } from "./get_kms_onchain_detail";

describe("getKmsOnChainDetail", () => {
  let client: ReturnType<typeof createClient>;
  let mockGet: any;

  beforeEach(() => {
    client = createClient({ apiKey: "test-api-key", baseURL: "https://api.test.com" });
    mockGet = vi.spyOn(client, "get");
  });

  it("parses slug, label, and policy fields on OnChainKmsContractSchema", async () => {
    mockGet.mockResolvedValue({
      chain_name: "Ethereum",
      chain_id: 1,
      contracts: [
        {
          slug: "fast-eth",
          label: "Ethereum (Fast Finality)",
          contract_address: "0x1111111111111111111111111111111111111111",
          chain_id: 1,
          chain_name: "Ethereum",
          k256_pubkey: "0x02aa",
          ca_pubkey: "0x04bb",
          gateway_contract_address: null,
          policy_chain_id: 8453,
          policy_contract_address: "0x2222222222222222222222222222222222222222",
          devices: [],
          os_images: [],
        },
      ],
    });

    const result = await getKmsOnChainDetail(client, { chain: "ethereum" });

    expect(mockGet).toHaveBeenCalledWith("/kms/on-chain/ethereum");
    expect(result.contracts[0]?.slug).toBe("fast-eth");
    expect(result.contracts[0]?.label).toBe("Ethereum (Fast Finality)");
    expect(result.contracts[0]?.policy_chain_id).toBe(8453);
    expect(result.contracts[0]?.policy_contract_address).toBe(
      "0x2222222222222222222222222222222222222222",
    );
  });

  it("safeGetKmsOnChainDetail accepts nullable optional contract fields", async () => {
    mockGet.mockResolvedValue({
      chain_name: "Base",
      chain_id: 8453,
      contracts: [
        {
          slug: null,
          label: null,
          contract_address: "0x3333333333333333333333333333333333333333",
          chain_id: 8453,
          chain_name: "Base",
          policy_chain_id: null,
          policy_contract_address: null,
          devices: [],
          os_images: [],
        },
      ],
    });

    const result = await safeGetKmsOnChainDetail(client, { chain: "base" });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.contracts[0]?.slug).toBeNull();
      expect(result.data.contracts[0]?.policy_chain_id).toBeNull();
    }
  });
});
