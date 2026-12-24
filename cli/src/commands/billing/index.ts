import { safeGetBillingBalance } from "@phala/cloud";
import { z } from "zod";
import {
	apiVersionOption,
	commonAuthOptions,
	jsonOption,
} from "@/src/core/common-flags";
import { defineCommand } from "@/src/core/define-command";
import type { CommandGroup } from "@/src/core/types";
import { getClientWithAuth } from "@/src/lib/client";

export const billingGroup: CommandGroup = {
	path: ["billing"],
	meta: {
		name: "billing",
		category: "profile",
		description: "Read workspace billing information",
		stability: "stable",
	},
};

export const billingBalanceCommand = defineCommand({
	path: ["billing", "balance"],
	meta: {
		name: "balance",
		category: "profile",
		description: "Show the workspace balance (requires usage:read)",
		stability: "stable",
		options: [
			...commonAuthOptions,
			jsonOption,
			{
				...apiVersionOption,
				argumentName: "YYYY-MM-DD",
				description:
					"Use a published API version for this balance request, even if the CLI does not list it yet",
			},
		],
		allowUnlistedApiVersion: true,
		examples: [
			{
				name: "Read the balance as JSON",
				value: "phala billing balance --json",
			},
		],
	},
	schema: z.object({
		json: z.boolean().default(false),
		apiToken: z.string().optional(),
	}),
	async handler(input, context) {
		const { client, auth } = await getClientWithAuth(context, {
			apiToken: input.apiToken,
		});
		if (!auth.apiKey && !auth.bearerToken) {
			context.fail('Not authenticated. Run "phala login" first.');
			return 1;
		}
		const result = await safeGetBillingBalance(client, {
			version: context.globalOptions?.apiVersion,
		});
		if (!result.success) {
			context.failWithError(result.error.cause ?? result.error, {
				operation: "Billing balance",
			});
			return 1;
		}

		const data = result.data;
		if (input.json) {
			context.success(data);
		} else if ("balance_status" in data) {
			const amount =
				data.balance === null
					? "unavailable"
					: `${data.balance} ${data.currency}`;
			context.stdout.write(
				`Balance: ${amount}${data.is_stale ? " (stale)" : ""}\n`,
			);
		} else {
			context.stdout.write(`Workspace ledger balance: ${data.balance} USD\n`);
		}
		return 0;
	},
});
