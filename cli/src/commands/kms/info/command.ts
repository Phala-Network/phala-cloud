import { z } from "zod";
import { jsonOption } from "@/src/core/common-flags";
import type { CommandMeta } from "@/src/core/types";

const slugArgument = {
	name: "slug",
	description: "KMS contract slug (e.g. phala, eth, fast-eth, base)",
	required: true,
	target: "slug",
};

export const kmsInfoCommandMeta: CommandMeta = {
	name: "info",
	aliases: ["get"],
	description: "Show details for a KMS contract by slug",
	stability: "unstable",
	arguments: [slugArgument],
	options: [jsonOption],
	examples: [
		{
			name: "Inspect the fast-eth KMS contract",
			value: "phala kms info fast-eth",
		},
		{
			name: "Inspect the eth KMS contract as JSON",
			value: "phala kms info eth --json",
		},
	],
};

export const kmsInfoCommandSchema = z.object({
	slug: z.string().trim().min(1, "KMS contract slug is required"),
	json: z.boolean().default(false),
});

export type KmsInfoCommandInput = z.infer<typeof kmsInfoCommandSchema>;
