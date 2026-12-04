import { z } from "zod";
import type { CommandMeta } from "@/src/core/types";
import { jsonOption } from "@/src/core/common-flags";

export const kmsListCommandMeta: CommandMeta = {
	name: "list",
	aliases: ["ls"],
	description: "List KMS contracts",
	stability: "unstable",
	options: [jsonOption],
	examples: [
		{
			name: "List KMS contracts. `CHAIN` and `CONTRACT_ADDRESS` identify the KMS. `POLICY_CHAIN` and `POLICY_CONTRACT_ADDRESS` show on-chain boot policy separately, or `-` when there is none.",
			value: "phala kms list",
		},
		{
			name: "Show `chain_id`, `contract_address`, `policy_chain_id`, and `policy_contract_address` as JSON. Cloud-managed KMS keeps `chain_id: 0` even with on-chain policy. Without on-chain policy, the API returns `null` for the policy fields.",
			value: "phala kms list --json",
		},
	],
};

export const kmsListCommandSchema = z.object({
	json: z.boolean().default(false),
});

export type KmsListCommandInput = z.infer<typeof kmsListCommandSchema>;
