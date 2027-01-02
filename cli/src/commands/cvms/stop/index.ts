import { safeGetCvmInfo, safeStopCvm, type VM } from "@phala/cloud";
import { CLOUD_URL } from "@/src/utils/constants";
import { getClient } from "@/src/lib/client";
import { waitForCvmPowerChange } from "@/src/utils/cvms";
import { logger } from "@/src/utils/logger";
import { retryOnConflict, throwIfCvmBusy } from "@/src/utils/retry";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import {
	cvmsStopCommandMeta,
	cvmsStopCommandSchema,
	type CvmsStopCommandInput,
} from "./command";

async function runCvmsStopCommand(
	input: CvmsStopCommandInput,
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
		const spinner = logger.startSpinner("Stopping CVM");

		const cvmId = context.cvmId;
		const result = await retryOnConflict(
			() => throwIfCvmBusy(safeStopCvm(client, cvmId)),
			{ spinner },
		);

		spinner.stop(true);

		if (!result.success) {
			context.failWithError(result.error.cause ?? result.error, {
				operation: "Stop CVM",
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
				"Stop",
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
				message: input.wait ? "CVM stopped" : "CVM stop requested",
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
			`Your CVM is ${input.wait ? "stopped" : "being stopped"}. You can check the dashboard for more details:
${CLOUD_URL}/dashboard/cvms/app_${response.app_id}`,
		);
		return 0;
	} catch (error) {
		context.failWithError(error, {
			operation: "Stop CVM",
			debug: Boolean((input as { debug?: boolean }).debug),
		});
		return 1;
	}
}

export const cvmsStopCommand = defineCommand({
	path: ["cvms", "stop"],
	meta: cvmsStopCommandMeta,
	schema: cvmsStopCommandSchema,
	handler: runCvmsStopCommand,
});

export default cvmsStopCommand;
