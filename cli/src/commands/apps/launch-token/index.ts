import {
	type AppLaunchTokenStatus,
	type StageAppLaunchTokenResult,
	safeClearAppLaunchToken,
	safeDiscardAppLaunchToken,
	safeGetAppLaunchTokenStatus,
	safePromoteAppLaunchToken,
	safeSetAppLaunchToken,
	safeStageAppLaunchToken,
} from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import { isInJsonMode } from "@/src/core/json-mode";
import type { CommandContext } from "@/src/core/types";
import { getClient } from "@/src/lib/client";
import { logger } from "@/src/utils/logger";
import {
	type AppsLaunchTokenAppInput,
	type AppsLaunchTokenSetCommandInput,
	type AppsLaunchTokenStageCommandInput,
	appsLaunchTokenAppSchema,
	appsLaunchTokenClearCommandMeta,
	appsLaunchTokenDiscardCommandMeta,
	appsLaunchTokenGroup,
	appsLaunchTokenPromoteCommandMeta,
	appsLaunchTokenSetCommandMeta,
	appsLaunchTokenSetCommandSchema,
	appsLaunchTokenStageCommandMeta,
	appsLaunchTokenStageCommandSchema,
	appsLaunchTokenStatusCommandMeta,
} from "./command";

type StagedCvm = StageAppLaunchTokenResult["cvms"][number];

function cvmLabel(cvm: { vm_uuid: string; name?: string | null }): string {
	return cvm.name ? `${cvm.name} (${cvm.vm_uuid})` : cvm.vm_uuid;
}

function writeLines(context: CommandContext, lines: string[]): void {
	context.stdout.write(`${lines.join("\n")}\n`);
}

function formatStatus(appId: string, status: AppLaunchTokenStatus): string[] {
	const lines = [
		`App ${appId}`,
		`Active hash:  ${status.active_hash ?? "none"}`,
		`Pending hash: ${status.pending_hash ?? "none"}`,
	];
	if (status.cvms.length === 0) {
		lines.push("", "No CVMs in this app.");
		return lines;
	}
	for (const cvm of status.cvms) {
		lines.push("", cvmLabel(cvm), `  Slot: ${cvm.slot}`);
		lines.push(`  Hash: ${cvm.launch_token_hash ?? "none"}`);
		if (cvm.has_staged_hash_change) {
			lines.push(
				`  Staged draft: ${cvm.staged_launch_token_hash ? `sets hash ${cvm.staged_launch_token_hash}` : "removes the hash"}`,
			);
		}
	}
	return lines;
}

function formatStageResults(
	result: StageAppLaunchTokenResult,
	target: "pending" | "none",
): string[] {
	const heading = result.dry_run
		? "Preview (nothing stored)"
		: "Staged drafts (nothing applied)";
	const lines = [
		`${heading}: ${target === "none" ? "remove the launch token hash" : `set launch token hash ${result.target_hash}`}`,
	];
	if (result.cvms.length === 0) lines.push("", "No CVMs in this app.");
	for (const cvm of result.cvms) {
		lines.push("", cvmLabel(cvm), `  Result: ${cvm.status}`);
		if (cvm.status === "error") {
			lines.push(
				`  Error: ${cvm.error_code ?? "unknown"} ${cvm.error_message ?? ""}`.trimEnd(),
			);
			continue;
		}
		if (cvm.status === "skipped") {
			lines.push("  Already at the target; nothing to stage.");
			continue;
		}
		lines.push(
			`  Compose hash: ${cvm.current_compose_hash ?? "Not available"} -> ${cvm.preview_compose_hash ?? "Not available"}`,
		);
		if (cvm.needs_onchain_registration) {
			lines.push(
				"  Needs on-chain registration: apply this draft with a signing key (see phala cvms draft apply --help).",
			);
		}
	}
	return lines;
}

function applySteps(
	cvms: { vm_uuid: string; name?: string | null }[],
	then: string,
): string[] {
	const lines = ["", "Next steps:"];
	if (cvms.length > 0) {
		lines.push(
			"  1. Review and apply each CVM's draft. Applying restarts the CVM.",
		);
		for (const cvm of cvms) {
			lines.push(
				`       phala cvms draft show ${cvm.vm_uuid}`,
				`       phala cvms draft apply ${cvm.vm_uuid} --wait`,
			);
		}
		lines.push(`  2. After every CVM has applied its draft:`);
	} else {
		lines.push("  1. Once every CVM runs the new compose:");
	}
	lines.push(`       ${then}`);
	return lines;
}

function stagedCvms(result: StageAppLaunchTokenResult): StagedCvm[] {
	return result.cvms.filter((cvm) => cvm.status === "staged");
}

function failedCvms(result: StageAppLaunchTokenResult): number {
	return result.cvms.filter((cvm) => cvm.status === "error").length;
}

/** Preview the stage with a dry run, then store the drafts. */
async function previewThenStage(
	context: CommandContext,
	appId: string,
	target: "pending" | "none",
): Promise<{
	preview: StageAppLaunchTokenResult;
	staged: StageAppLaunchTokenResult;
}> {
	const client = await getClient(context);
	const preview = await safeStageAppLaunchToken(client, {
		appId,
		target,
		dryRun: true,
	});
	if (!preview.success) throw preview.error;
	if (!isInJsonMode()) {
		writeLines(context, ["", ...formatStageResults(preview.data, target)]);
	}
	const staged = await safeStageAppLaunchToken(client, { appId, target });
	if (!staged.success) throw staged.error;
	if (!isInJsonMode()) {
		writeLines(context, ["", ...formatStageResults(staged.data, target)]);
	}
	return { preview: preview.data, staged: staged.data };
}

function warnFailed(result: StageAppLaunchTokenResult, appId: string): boolean {
	const failed = failedCvms(result);
	if (failed === 0) return false;
	logger.warn(
		`${failed} CVM(s) could not be staged. Fix the errors above, then run: phala apps launch-token stage ${appId}`,
	);
	return true;
}

type Run<I> = (input: I, context: CommandContext) => Promise<number>;

function guarded<I>(operation: string, run: Run<I>): Run<I> {
	return async (input, context) => {
		try {
			return await run(input, context);
		} catch (error) {
			context.failWithError(error, { operation });
			return 1;
		}
	};
}

const runStatus = guarded<AppsLaunchTokenAppInput>(
	"Get app launch token status",
	async (input, context) => {
		const result = await safeGetAppLaunchTokenStatus(await getClient(context), {
			appId: input.appId,
		});
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			context.success(result.data);
			return 0;
		}
		writeLines(context, formatStatus(input.appId, result.data));
		return 0;
	},
);

const runSet = guarded<AppsLaunchTokenSetCommandInput>(
	"Set app launch token",
	async (input, context) => {
		const client = await getClient(context);
		const created = await safeSetAppLaunchToken(client, {
			appId: input.appId,
			launchToken: input.token,
		});
		if (!created.success) throw created.error;
		const { launch_token, launch_token_hash } = created.data;
		if (!isInJsonMode()) {
			writeLines(context, [
				`Pending launch token:      ${launch_token}`,
				`Pending launch token hash: ${launch_token_hash}`,
			]);
			logger.warn(
				"This is the only time the launch token is shown. Store it. The active token and every CVM are unchanged.",
			);
		}
		if (input.noStage) {
			if (isInJsonMode()) {
				context.success({ ...created.data, preview: null, stage: null });
			} else {
				writeLines(context, [
					"",
					`Nothing staged. Stage it on the CVMs with: phala apps launch-token stage ${input.appId}`,
				]);
			}
			return 0;
		}
		const { preview, staged } = await previewThenStage(
			context,
			input.appId,
			"pending",
		);
		if (isInJsonMode()) {
			context.success({ ...created.data, preview, stage: staged });
		} else {
			writeLines(
				context,
				applySteps(
					stagedCvms(staged),
					`phala apps launch-token promote ${input.appId}`,
				),
			);
		}
		return warnFailed(staged, input.appId) ? 1 : 0;
	},
);

const runStage = guarded<AppsLaunchTokenStageCommandInput>(
	"Stage app launch token",
	async (input, context) => {
		const result = await safeStageAppLaunchToken(await getClient(context), {
			appId: input.appId,
			target: input.target,
			dryRun: input.dryRun,
		});
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			context.success(result.data);
		} else {
			writeLines(context, formatStageResults(result.data, input.target));
			if (!input.dryRun) {
				writeLines(
					context,
					applySteps(
						stagedCvms(result.data),
						input.target === "none"
							? `phala apps launch-token clear ${input.appId}`
							: `phala apps launch-token promote ${input.appId}`,
					),
				);
			}
		}
		return warnFailed(result.data, input.appId) ? 1 : 0;
	},
);

const runPromote = guarded<AppsLaunchTokenAppInput>(
	"Promote app launch token",
	async (input, context) => {
		const result = await safePromoteAppLaunchToken(await getClient(context), {
			appId: input.appId,
		});
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			context.success(result.data);
			return 0;
		}
		logger.success(`Pending launch token of app ${input.appId} is now active`);
		writeLines(context, [`Active hash: ${result.data.active_hash ?? "none"}`]);
		return 0;
	},
);

const runDiscard = guarded<AppsLaunchTokenAppInput>(
	"Discard pending app launch token",
	async (input, context) => {
		const result = await safeDiscardAppLaunchToken(await getClient(context), {
			appId: input.appId,
		});
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			context.success({ app_id: input.appId, discarded: true });
			return 0;
		}
		logger.success(`Pending launch token of app ${input.appId} discarded`);
		return 0;
	},
);

const runClear = guarded<AppsLaunchTokenAppInput>(
	"Clear app launch token",
	async (input, context) => {
		const client = await getClient(context);
		const status = await safeGetAppLaunchTokenStatus(client, {
			appId: input.appId,
		});
		if (!status.success) throw status.error;
		const carriers = status.data.cvms.filter((cvm) => cvm.slot !== "none");
		if (carriers.length > 0) {
			// CVMs would fail closed without their token: stage the hash removal first.
			if (!isInJsonMode()) {
				writeLines(context, [
					`${carriers.length} CVM(s) still carry a launch token hash. Staging its removal first.`,
				]);
			}
			const { preview, staged } = await previewThenStage(
				context,
				input.appId,
				"none",
			);
			if (isInJsonMode()) {
				context.success({
					app_id: input.appId,
					cleared: false,
					preview,
					stage: staged,
				});
			} else {
				writeLines(
					context,
					applySteps(carriers, `phala apps launch-token clear ${input.appId}`),
				);
			}
			return warnFailed(staged, input.appId) ? 1 : 0;
		}
		const result = await safeClearAppLaunchToken(client, {
			appId: input.appId,
		});
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			context.success({ app_id: input.appId, cleared: true });
			return 0;
		}
		logger.success(`Launch token of app ${input.appId} cleared`);
		return 0;
	},
);

export const appsLaunchTokenStatusCommand = defineCommand({
	path: ["apps", "launch-token", "status"],
	meta: appsLaunchTokenStatusCommandMeta,
	schema: appsLaunchTokenAppSchema,
	handler: runStatus,
});

export const appsLaunchTokenSetCommand = defineCommand({
	path: ["apps", "launch-token", "set"],
	meta: appsLaunchTokenSetCommandMeta,
	schema: appsLaunchTokenSetCommandSchema,
	handler: runSet,
});

export const appsLaunchTokenStageCommand = defineCommand({
	path: ["apps", "launch-token", "stage"],
	meta: appsLaunchTokenStageCommandMeta,
	schema: appsLaunchTokenStageCommandSchema,
	handler: runStage,
});

export const appsLaunchTokenPromoteCommand = defineCommand({
	path: ["apps", "launch-token", "promote"],
	meta: appsLaunchTokenPromoteCommandMeta,
	schema: appsLaunchTokenAppSchema,
	handler: runPromote,
});

export const appsLaunchTokenDiscardCommand = defineCommand({
	path: ["apps", "launch-token", "discard"],
	meta: appsLaunchTokenDiscardCommandMeta,
	schema: appsLaunchTokenAppSchema,
	handler: runDiscard,
});

export const appsLaunchTokenClearCommand = defineCommand({
	path: ["apps", "launch-token", "clear"],
	meta: appsLaunchTokenClearCommandMeta,
	schema: appsLaunchTokenAppSchema,
	handler: runClear,
});

export const appsLaunchTokenCommands = {
	group: appsLaunchTokenGroup,
	commands: [
		appsLaunchTokenStatusCommand,
		appsLaunchTokenSetCommand,
		appsLaunchTokenStageCommand,
		appsLaunchTokenPromoteCommand,
		appsLaunchTokenDiscardCommand,
		appsLaunchTokenClearCommand,
	],
};
