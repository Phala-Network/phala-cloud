import {
	type AppLaunchTokenStatus,
	type StageAppLaunchTokenResult,
	safeCancelAppLaunchTokenChange,
	safeGetAppLaunchTokenStatus,
	safeSetAppLaunchToken,
	safeStageAppLaunchToken,
} from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import { isInJsonMode } from "@/src/core/json-mode";
import type { CommandContext } from "@/src/core/types";
import { type CliApiClient, getClient } from "@/src/lib/client";
import { logger } from "@/src/utils/logger";
import {
	type AppsLaunchTokenAppInput,
	type AppsLaunchTokenSetCommandInput,
	type AppsLaunchTokenStageCommandInput,
	appsLaunchTokenAppSchema,
	appsLaunchTokenCancelCommandMeta,
	appsLaunchTokenGroup,
	appsLaunchTokenSetCommandMeta,
	appsLaunchTokenSetCommandSchema,
	appsLaunchTokenStageCommandMeta,
	appsLaunchTokenStageCommandSchema,
	appsLaunchTokenStatusCommandMeta,
} from "./command";

type StagedCvm = StageAppLaunchTokenResult["cvms"][number];
type StageTarget = "newest" | "none";

function cvmLabel(cvm: { vm_uuid: string; name?: string | null }): string {
	return cvm.name ? `${cvm.name} (${cvm.vm_uuid})` : cvm.vm_uuid;
}

function writeLines(context: CommandContext, lines: string[]): void {
	context.stdout.write(`${lines.join("\n")}\n`);
}

function formatState(status: AppLaunchTokenStatus): string {
	if (status.change_target === null) return status.state;
	const target =
		status.change_target === "token"
			? `hash ${status.target_hash}`
			: "no launch token hash";
	return `${status.state} (moving to ${target}; ${status.cvm_applied} of ${status.cvm_total} CVMs there)`;
}

function requiresToken(cvm: StatusCvm): string {
	if (cvm.requires_token === null) return "unknown (compose could not be read)";
	return cvm.requires_token ? "yes" : "no";
}

function formatStatus(appId: string, status: AppLaunchTokenStatus): string[] {
	const lines = [`App ${appId}`, `State: ${formatState(status)}`];
	if (status.cvms.length === 0) {
		lines.push("", "No CVMs in this app.");
		return lines;
	}
	for (const cvm of status.cvms) {
		lines.push("", cvmLabel(cvm), `  Requires token: ${requiresToken(cvm)}`);
		lines.push(`  Hash: ${cvm.launch_token_hash ?? "none"}`);
		if (cvm.has_staged_change) {
			lines.push(
				`  Staged draft: ${cvm.staged_launch_token_hash ? `sets hash ${cvm.staged_launch_token_hash}` : "removes the hash"}`,
			);
		}
		if (status.change_target !== null) {
			lines.push(`  At target: ${cvm.at_target ? "yes" : "no"}`);
		}
	}
	return lines;
}

function formatStageResults(
	result: StageAppLaunchTokenResult,
	target: StageTarget,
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
		if (cvm.diff) {
			lines.push(
				"  Diff:",
				...cvm.diff.split("\n").map((line) => `    ${line}`),
			);
		}
	}
	return lines;
}

type CvmRef = { vm_uuid: string; name?: string | null };
type StatusCvm = AppLaunchTokenStatus["cvms"][number];

function applySteps(
	cvms: CvmRef[],
	attention: string[],
	appId: string,
	target: StageTarget,
): string[] {
	const lines = ["", "Next steps:"];
	let step = 1;
	if (cvms.length > 0) {
		lines.push(
			`  ${step++}. Review and apply each CVM's draft. Applying restarts the CVM.`,
		);
		for (const cvm of cvms) {
			lines.push(
				`       phala cvms draft show ${cvm.vm_uuid}`,
				`       phala cvms draft apply ${cvm.vm_uuid} --wait`,
			);
		}
	}
	lines.push(
		`  ${step++}. Check progress. Once every CVM has applied its draft, the state is ${target === "none" ? "off" : "on"}:`,
		`       phala apps launch-token status ${appId}`,
		`  To drop the staged change instead: phala apps launch-token cancel ${appId}`,
	);
	lines.push(...attention);
	return lines;
}

/** CVMs the next steps cannot move forward by applying a draft. */
function attentionLines(appId: string, status: AppLaunchTokenStatus): string[] {
	return status.cvms
		.filter((cvm) => cvm.requires_token === null)
		.map(
			(cvm) =>
				`  ! ${cvmLabel(cvm)}: its compose could not be read. Run phala apps launch-token status ${appId} again before continuing.`,
		);
}

/** CVMs that hold a draft changing the hash: freshly staged, or already staged earlier. */
function draftCvms(
	result: StageAppLaunchTokenResult,
	status: AppLaunchTokenStatus,
): StagedCvm[] {
	const staged = new Map(status.cvms.map((cvm) => [cvm.vm_uuid, cvm]));
	return result.cvms.filter(
		(cvm) =>
			cvm.status === "staged" ||
			(cvm.status === "skipped" &&
				staged.get(cvm.vm_uuid)?.has_staged_change === true),
	);
}

function failedCvms(result: StageAppLaunchTokenResult): number {
	return result.cvms.filter((cvm) => cvm.status === "error").length;
}

type StageOutcome = {
	preview: StageAppLaunchTokenResult;
	/** Null when the preview showed nothing to stage. */
	staged: StageAppLaunchTokenResult | null;
	/** The result to show: the staged one, or the preview when nothing was staged. */
	final: StageAppLaunchTokenResult;
};

/** Preview the stage with a dry run, then store the drafts when there is something to stage. */
async function previewThenStage(
	client: CliApiClient,
	appId: string,
	target: StageTarget,
): Promise<StageOutcome> {
	const preview = await safeStageAppLaunchToken(client, {
		appId,
		target,
		dryRun: true,
	});
	if (!preview.success) throw preview.error;
	if (!preview.data.cvms.some((cvm) => cvm.status === "preview")) {
		return { preview: preview.data, staged: null, final: preview.data };
	}
	const staged = await safeStageAppLaunchToken(client, { appId, target });
	if (!staged.success) throw staged.error;
	return { preview: preview.data, staged: staged.data, final: staged.data };
}

async function fetchStatus(
	client: CliApiClient,
	appId: string,
): Promise<AppLaunchTokenStatus> {
	const status = await safeGetAppLaunchTokenStatus(client, { appId });
	if (!status.success) throw status.error;
	return status.data;
}

/** Print the stage result and the next steps (human mode). */
async function printStageOutcome(
	context: CommandContext,
	client: CliApiClient,
	appId: string,
	target: StageTarget,
	outcome: StageOutcome,
): Promise<void> {
	writeLines(context, ["", ...formatStageResults(outcome.final, target)]);
	const status = await fetchStatus(client, appId);
	writeLines(
		context,
		applySteps(
			draftCvms(outcome.final, status),
			attentionLines(appId, status),
			appId,
			target,
		),
	);
}

/**
 * Report CVMs that failed to stage. A JSON run reports it as a failure envelope
 * (success: false, exit 1) that still carries `details`.
 */
function reportFailed(
	context: CommandContext,
	appId: string,
	result: StageAppLaunchTokenResult,
	details: Record<string, unknown>,
): boolean {
	const failed = failedCvms(result);
	if (failed === 0) return false;
	const message = `${failed} CVM(s) could not be staged. Fix the errors, then run: phala apps launch-token stage ${appId}`;
	if (isInJsonMode()) context.fail(message, details);
	else logger.warn(message);
	return true;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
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
		const tokenDetails = { launch_token, launch_token_hash };
		if (!isInJsonMode()) {
			writeLines(context, [
				`Launch token:      ${launch_token}`,
				`Launch token hash: ${launch_token_hash}`,
			]);
			logger.warn(
				"This is the only time the launch token is shown. Store it. Every CVM is unchanged until you apply its draft.",
			);
		}
		if (input.noStage) {
			if (isInJsonMode()) {
				context.success({ ...tokenDetails, preview: null, stage: null });
			} else {
				writeLines(context, [
					"",
					`Nothing staged. Stage it on the CVMs with: phala apps launch-token stage ${input.appId}`,
				]);
			}
			return 0;
		}
		try {
			const outcome = await previewThenStage(client, input.appId, "newest");
			const details = {
				...tokenDetails,
				preview: outcome.preview,
				stage: outcome.staged,
			};
			if (isInJsonMode()) {
				if (reportFailed(context, input.appId, outcome.final, details)) {
					return 1;
				}
				context.success(details);
				return 0;
			}
			await printStageOutcome(context, client, input.appId, "newest", outcome);
			return reportFailed(context, input.appId, outcome.final, details) ? 1 : 0;
		} catch (error) {
			// The plaintext token is shown only once: a JSON failure must still carry it.
			if (!isInJsonMode()) throw error;
			context.fail(errorMessage(error), tokenDetails);
			return 1;
		}
	},
);

const runStage = guarded<AppsLaunchTokenStageCommandInput>(
	"Stage app launch token",
	async (input, context) => {
		const client = await getClient(context);
		const result = await safeStageAppLaunchToken(client, {
			appId: input.appId,
			target: input.target,
			dryRun: input.dryRun,
		});
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			if (reportFailed(context, input.appId, result.data, result.data)) {
				return 1;
			}
			context.success(result.data);
			return 0;
		}
		if (input.dryRun) {
			writeLines(context, formatStageResults(result.data, input.target));
		} else {
			await printStageOutcome(context, client, input.appId, input.target, {
				preview: result.data,
				staged: result.data,
				final: result.data,
			});
		}
		return reportFailed(context, input.appId, result.data, result.data) ? 1 : 0;
	},
);

const runCancel = guarded<AppsLaunchTokenAppInput>(
	"Cancel app launch token change",
	async (input, context) => {
		const result = await safeCancelAppLaunchTokenChange(
			await getClient(context),
			{ appId: input.appId },
		);
		if (!result.success) throw result.error;
		if (isInJsonMode()) {
			context.success({ app_id: input.appId, cancelled: true });
			return 0;
		}
		logger.success(
			`Staged launch token changes of app ${input.appId} cancelled. No token was touched.`,
		);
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

export const appsLaunchTokenCancelCommand = defineCommand({
	path: ["apps", "launch-token", "cancel"],
	meta: appsLaunchTokenCancelCommandMeta,
	schema: appsLaunchTokenAppSchema,
	handler: runCancel,
});

export const appsLaunchTokenCommands = {
	group: appsLaunchTokenGroup,
	commands: [
		appsLaunchTokenStatusCommand,
		appsLaunchTokenSetCommand,
		appsLaunchTokenStageCommand,
		appsLaunchTokenCancelCommand,
	],
};
