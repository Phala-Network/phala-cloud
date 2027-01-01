import { safeGetCvmInfo, safeStartCvm, type VM } from "@phala/cloud";
import { CLOUD_URL } from "@/src/utils/constants";
import { getClient } from "@/src/lib/client";
import { waitForCvmPowerChange } from "@/src/utils/cvms";
import { logger } from "@/src/utils/logger";
import { retryOnConflict, throwIfCvmBusy } from "@/src/utils/retry";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import {
	cvmsStartCommandMeta,
	cvmsStartCommandSchema,
	type CvmsStartCommandInput,
} from "./command";

async function runCvmsStartCommand(
	input: CvmsStartCommandInput,
	context: CommandContext,
): Promise<number> {
	if (!context.cvmId) {
		context.fail(
			"No CVM ID provided. Use --interactive to select interactively.",
		);
		return 1;
	}

	try {
		const client = await getClient(context);
		const isJson = context.globalOptions?.json === true;
		const spinner = logger.startSpinner("Starting CVM");

		const cvmId = context.cvmId;
		const result = await retryOnConflict(
			() => throwIfCvmBusy(safeStartCvm(client, cvmId)),
			{ spinner },
		);

		spinner.stop(true);

		if (!result.success) {
			context.failWithError(result.error.cause ?? result.error, {
				operation: "Start CVM",
				debug: Boolean((input as { debug?: boolean }).debug),
			});
			return 1;
		}

		let response = result.data as VM;
		if (input.wait) {
			const waitId = response.vm_uuid ?? `app_${response.app_id}`;
			await waitForCvmPowerChange(
				client,
				waitId,
				response.correlation_id,
				context,
				"Start",
			);
			// Show the confirmed state; the request response still has the old one.
			const confirmed = await safeGetCvmInfo(client, { id: waitId });
			if (confirmed.success) {
				response = { ...response, status: confirmed.data.status };
			}
		}
		if (isJson) {
			context.success({
				cvm: response,
				dashboardUrl: `${CLOUD_URL}/dashboard/cvms/app_${response.app_id}`,
				message: input.wait ? "CVM running" : "CVM start requested",
			});
			return 0;
		}
		logger.break();

		logger.keyValueTable(
			{
				"CVM ID": response.id,
				Name: response.name,
				Status: response.status,
				"App ID": `app_${response.app_id}`,
			},
			{ borderStyle: "rounded" },
		);

		logger.break();
		logger.success(
			`Your CVM is ${input.wait ? "running" : "being started"}. You can check the dashboard for more details:
${CLOUD_URL}/dashboard/cvms/app_${response.app_id}`,
		);
		return 0;
	} catch (error) {
		context.failWithError(error, {
			operation: "Start CVM",
			debug: Boolean((input as { debug?: boolean }).debug),
		});
		return 1;
	}
}

export const cvmsStartCommand = defineCommand({
	path: ["cvms", "start"],
	meta: cvmsStartCommandMeta,
	schema: cvmsStartCommandSchema,
	handler: runCvmsStartCommand,
});

export default cvmsStartCommand;
