import chalk from "chalk";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClient, resolveTimeoutSeconds } from "@/src/lib/client";
import { listAppsWithCvmStatus } from "@/src/lib/apps/list-apps-with-cvm-status";
import { printTable } from "@/src/lib/table";
import { logger } from "@/src/utils/logger";

function isTimeoutCause(cause: unknown): boolean {
	return (
		cause !== null &&
		typeof cause === "object" &&
		"code" in cause &&
		(cause as { code?: unknown }).code === "TIMEOUT"
	);
}

function formatTimeoutMessage(timeoutSeconds: number): string {
	return `Request timed out after ${timeoutSeconds}s.\n  Retry with --timeout <seconds> to allow more time.`;
}

import {
	cvmsListCommandMeta,
	cvmsListCommandSchema,
	type CvmsListCommandInput,
} from "./command";

function formatStatus(status: string): string {
	if (status.toLowerCase().endsWith("ing")) return chalk.yellow(status);
	if (status === "running") return chalk.green(status);
	if (status === "stopped") return chalk.red(status);
	return chalk.yellow(status);
}

async function runCvmsListCommand(
	input: CvmsListCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		const client = await getClient(context);
		const result = await listAppsWithCvmStatus(client as never, {
			page: input.page,
			pageSize: input.pageSize,
			search: input.search,
			status: input.status,
			listed: input.listed,
			baseImage: input.baseImage,
			instanceType: input.instanceType,
			kmsSlug: input.kmsSlug,
			kmsType: input.kmsType,
			node: input.node,
			region: input.region,
		});

		if (result.success === false) {
			const cause = result.error.cause;
			if (isTimeoutCause(cause)) {
				context.fail(formatTimeoutMessage(resolveTimeoutSeconds(context)));
				return 1;
			}
			context.failWithError(cause ?? result.error, {
				operation: "List CVMs",
				debug: Boolean((input as { debug?: boolean }).debug),
			});
			return 1;
		}

		const data = result.data;

		if (input.json) {
			context.success(data);
			return 0;
		}

		const columns = ["APP_ID", "CVM", "STATUS", "UPTIME"] as const;
		const rows = data.items.map((item) => ({
			APP_ID: item.appId,
			CVM: item.cvmName,
			STATUS: formatStatus(item.status),
			UPTIME: item.uptime ?? "-",
		}));

		if (rows.length === 0) {
			logger.info("No CVMs found");
			return 0;
		}

		printTable(columns, rows);
		logger.info(`Page ${data.page}/${data.totalPages} (total ${data.total})`);
		return 0;
	} catch (error) {
		context.failWithError(error, {
			operation: "List CVMs",
			debug: Boolean((input as { debug?: boolean }).debug),
		});
		return 1;
	}
}

export const cvmsListCommand = defineCommand({
	path: ["cvms", "list"],
	meta: cvmsListCommandMeta,
	schema: cvmsListCommandSchema,
	handler: runCvmsListCommand,
});

export default cvmsListCommand;
