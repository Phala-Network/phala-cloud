import { safeGetKmsContract } from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClient } from "@/src/lib/client";
import {
	type KmsInfoCommandInput,
	kmsInfoCommandMeta,
	kmsInfoCommandSchema,
} from "./command";

const CHAIN_EXPLORERS: Record<number, string> = {
	1: "https://etherscan.io",
	8453: "https://basescan.org",
};

const CHAIN_NAMES: Record<number, string> = {
	0: "phala",
	1: "ethereum",
	8453: "base",
	31337: "anvil",
};

function explorerUrl(chainId: number, address: string): string | null {
	const base = CHAIN_EXPLORERS[chainId];
	return base && address.startsWith("0x") ? `${base}/address/${address}` : null;
}

function hex(value: string | null | undefined): string {
	if (!value) return "-";
	return value.startsWith("0x") ? value : `0x${value}`;
}

const LABEL_WIDTH = 16;

async function runKmsInfoCommand(
	input: KmsInfoCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		const client = await getClient(context);
		const result = await safeGetKmsContract(client, { slug: input.slug });

		if (!result.success) {
			context.failWithError(result.error.cause ?? result.error, {
				operation: "Get KMS contract",
				debug: Boolean((input as { debug?: boolean }).debug),
			});
			return 1;
		}

		const contract = result.data;

		if (input.json) {
			context.success(contract);
			return 0;
		}

		const extra = contract as {
			policy_chain_id?: number | null;
			policy_contract_address?: string | null;
			block_tag?: string | null;
			finality_eta_seconds?: number | null;
			finality_confirmations?: number | null;
		};

		const lines: string[] = [];
		const kv = (label: string, value: string) => {
			lines.push(`${label.padEnd(LABEL_WIDTH)}${value}`);
		};

		kv("Slug", contract.slug ?? "-");
		if (contract.label) kv("Label", contract.label);
		kv("ID", contract.id);
		const chainLabel = CHAIN_NAMES[contract.chain_id]
			? `${CHAIN_NAMES[contract.chain_id]} (${contract.chain_id})`
			: String(contract.chain_id);
		kv("Chain", chainLabel);
		kv("Contract", contract.contract_address);
		const contractUrl = explorerUrl(
			contract.chain_id,
			contract.contract_address,
		);
		if (contractUrl) kv("", contractUrl);

		if (extra.policy_chain_id != null) {
			kv("Policy chain", String(extra.policy_chain_id));
		}
		if (extra.policy_contract_address) {
			kv("Policy", extra.policy_contract_address);
			if (extra.policy_chain_id != null) {
				const policyUrl = explorerUrl(
					extra.policy_chain_id,
					extra.policy_contract_address,
				);
				if (policyUrl) kv("", policyUrl);
			}
		}
		if (extra.block_tag) kv("Block tag", extra.block_tag);
		if (extra.finality_eta_seconds != null) {
			kv("Finality ETA", `${extra.finality_eta_seconds}s`);
		}
		if (extra.finality_confirmations != null) {
			kv("Confirmations", String(extra.finality_confirmations));
		}
		kv("Nodes", String(contract.node_count));
		kv("K256 pubkey", hex(contract.k256_pubkey));
		kv("CA pubkey", hex(contract.ca_pubkey));

		context.stdout.write(`${lines.join("\n")}\n`);
		return 0;
	} catch (error) {
		context.failWithError(error, {
			operation: "Get KMS contract",
			debug: Boolean((input as { debug?: boolean }).debug),
		});
		return 1;
	}
}

export const kmsInfoCommand = defineCommand({
	path: ["kms", "info"],
	meta: kmsInfoCommandMeta,
	schema: kmsInfoCommandSchema,
	handler: runKmsInfoCommand,
});
