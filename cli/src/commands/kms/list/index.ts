import {
	type KmsContractInfo,
	type ListKmsContractsResponse,
	safeListKmsContracts,
} from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext, CommandMeta } from "@/src/core/types";
import { getClient } from "@/src/lib/client";
import { printTable } from "@/src/lib/table";
import { formatEtaDuration } from "@/src/utils/finality";
import { logger } from "@/src/utils/logger";
import {
	kmsListCommandMeta,
	kmsListCommandSchema,
	type KmsListCommandInput,
} from "./command";

const CHAIN_NAMES: Record<number, string> = {
	0: "phala",
	1: "ethereum",
	8453: "base",
	31337: "anvil",
};

function chainName(chainId: number): string {
	return CHAIN_NAMES[chainId] ?? `chain-${chainId}`;
}

// The backend caps page_size at 100.
const PAGE_SIZE = 100;

function finalityLabel(c: KmsContractInfo): string {
	if (c.chain_id === 0 || !c.block_tag) return "-";
	return c.finality_eta_seconds == null
		? c.block_tag
		: `${c.block_tag} (~${formatEtaDuration(c.finality_eta_seconds)})`;
}

/** Phala KMS (chain 0) first, then by slug. Contracts without a slug go last. */
function sortForDisplay(items: readonly KmsContractInfo[]) {
	const rank = (c: KmsContractInfo) => (c.chain_id === 0 ? 0 : 1);
	const key = (c: KmsContractInfo) => c.slug ?? c.id;
	return [...items].sort(
		(a, b) =>
			rank(a) - rank(b) ||
			Number(a.slug === null) - Number(b.slug === null) ||
			(key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0),
	);
}

/**
 * Fetch every page. The result keeps the backend's list envelope, with all
 * items on a single page (page 1 of 1, page_size equal to the item count).
 */
async function fetchAllKmsContracts(
	client: Parameters<typeof safeListKmsContracts>[0],
) {
	const items: KmsContractInfo[] = [];
	let page = 1;
	for (;;) {
		const result = await safeListKmsContracts(client, {
			page,
			page_size: PAGE_SIZE,
		});
		if (!result.success)
			return { success: false as const, error: result.error };
		items.push(...result.data.items);
		if (page >= result.data.pages || result.data.items.length === 0) {
			const data: ListKmsContractsResponse = {
				...result.data,
				items,
				page: 1,
				page_size: items.length,
				pages: 1,
			};
			return { success: true as const, data };
		}
		page += 1;
	}
}

async function runKmsListCommand(
	input: KmsListCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		const client = await getClient(context);

		const result = await fetchAllKmsContracts(client);

		if (!result.success) {
			context.failWithError(result.error.cause ?? result.error, {
				operation: "List KMS",
				debug: Boolean((input as { debug?: boolean }).debug),
			});
			return 1;
		}

		const data = result.data;

		if (input.json) {
			context.success(data);
			return 0;
		}

		if (data.items.length === 0) {
			logger.info("No KMS contracts found");
			return 0;
		}

		const columns = [
			"SLUG",
			"LABEL",
			"CHAIN",
			"CONTRACT_ADDRESS",
			"FINALITY",
			"NODES",
			"POLICY_CHAIN",
			"POLICY_CONTRACT_ADDRESS",
		] as const;
		const rows = sortForDisplay(data.items).map((c) => ({
			SLUG: c.slug ?? "-",
			LABEL: c.label ?? "-",
			CHAIN: chainName(c.chain_id),
			CONTRACT_ADDRESS: c.contract_address,
			FINALITY: finalityLabel(c),
			NODES: String(c.node_count),
			POLICY_CHAIN:
				c.policy_chain_id == null ? "-" : chainName(c.policy_chain_id),
			POLICY_CONTRACT_ADDRESS: c.policy_contract_address ?? "-",
		}));

		printTable(columns, rows);
		return 0;
	} catch (error) {
		context.failWithError(error, {
			operation: "List KMS",
			debug: Boolean((input as { debug?: boolean }).debug),
		});
		return 1;
	}
}

const kmsRootCommandMeta: CommandMeta = {
	name: "kms",
	description: "List and manage KMS contracts",
	stability: "stable",
};

export const kmsListCommand = defineCommand({
	path: ["kms", "list"],
	meta: kmsListCommandMeta,
	schema: kmsListCommandSchema,
	handler: runKmsListCommand,
});

export const kmsCommand = defineCommand({
	path: ["kms"],
	meta: kmsRootCommandMeta,
	schema: kmsListCommandSchema,
	handler: runKmsListCommand,
});
