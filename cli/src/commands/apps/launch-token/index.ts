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
import { type CliApiClient, getClient } from "@/src/lib/client";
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

type CvmRef = { vm_uuid: string; name?: string | null };
type StatusCvm = AppLaunchTokenStatus["cvms"][number];

function applySteps(
	cvms: CvmRef[],
	attention: string[],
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
		lines.push("  2. After every CVM has applied its draft:");
	} else {
		lines.push("  1. Once every CVM runs the new compose:");
	}
	lines.push(`       ${then}`);
	lines.push(...attention);
	return lines;
}

/** CVMs the next steps cannot move forward by applying a draft. */
function attentionLines(appId: string, status: AppLaunchTokenStatus): string[] {
	const lines: string[] = [];
	for (const cvm of status.cvms) {
		if (cvm.slot === "stale") {
			lines.push(
				`  ! ${cvmLabel(cvm)} carries a hash that neither token opens, so it cannot boot. Set a valid hash with: phala deploy --cvm-id ${cvm.vm_uuid} --launch-token-hash <hash> (applies now and restarts the CVM)`,
			);
		} else if (cvm.slot === "unknown") {
			lines.push(
				`  ! ${cvmLabel(cvm)}: its compose could not be read. Run phala apps launch-token status ${appId} again before continuing.`,
			);
		}
	}
	return lines;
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
				staged.get(cvm.vm_uuid)?.has_staged_hash_change === true),
	);
}

/** CVMs whose draft sets a launch token hash. */
function hashDraftCvms(status: AppLaunchTokenStatus): StatusCvm[] {
	return status.cvms.filter(
		(cvm) => cvm.has_staged_hash_change && cvm.staged_launch_token_hash,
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
	target: "pending" | "none",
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
	target: "pending" | "none",
	outcome: StageOutcome,
	then: string,
): Promise<void> {
	writeLines(context, ["", ...formatStageResults(outcome.final, target)]);
	const status = await fetchStatus(client, appId);
	writeLines(
		context,
		applySteps(
			draftCvms(outcome.final, status),
			attentionLines(appId, status),
			then,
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
				`Pending launch token:      ${launch_token}`,
				`Pending launch token hash: ${launch_token_hash}`,
			]);
			logger.warn(
				"This is the only time the launch token is shown. Store it. The active token and every CVM are unchanged.",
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
			const outcome = await previewThenStage(client, input.appId, "pending");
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
			await printStageOutcome(
				context,
				client,
				input.appId,
				"pending",
				outcome,
				`phala apps launch-token promote ${input.appId}`,
			);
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
			await printStageOutcome(
				context,
				client,
				input.appId,
				input.target,
				{ preview: result.data, staged: result.data, final: result.data },
				input.target === "none"
					? `phala apps launch-token clear ${input.appId}`
					: `phala apps launch-token promote ${input.appId}`,
			);
		}
		return reportFailed(context, input.appId, result.data, result.data) ? 1 : 0;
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
		const client = await getClient(context);
		const status = await fetchStatus(client, input.appId);
		const blocking = hashDraftCvms(status).filter(
			(cvm) =>
				status.pending_hash !== null &&
				cvm.staged_launch_token_hash?.toLowerCase() === status.pending_hash,
		);
		if (blocking.length > 0) {
			throw new Error(
				[
					"Cannot discard the pending launch token: these CVMs have a staged draft that sets its hash.",
					...blocking.map((cvm) => `  ${cvmLabel(cvm)}`),
					"Apply their drafts and promote the token instead, or drop each draft first (this discards all of that CVM's staged changes):",
					...blocking.map((cvm) => `  phala cvms draft discard ${cvm.vm_uuid}`),
				].join("\n"),
			);
		}
		const result = await safeDiscardAppLaunchToken(client, {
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
		const status = await fetchStatus(client, input.appId);
		// A CVM blocks the clear while it carries a hash or a draft sets one.
		const draftOnly = new Set(hashDraftCvms(status).map((cvm) => cvm.vm_uuid));
		const blocking = status.cvms.filter(
			(cvm) => cvm.slot !== "none" || draftOnly.has(cvm.vm_uuid),
		);
		if (blocking.length === 0) {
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
		}
		// Without their token the CVMs would fail closed: stage the hash removal first.
		if (!isInJsonMode()) {
			writeLines(context, [
				`${blocking.length} CVM(s) carry a launch token hash or have a draft that sets one. Staging its removal first:`,
				...blocking.map((cvm) => `  ${cvmLabel(cvm)}`),
			]);
		}
		const outcome = await previewThenStage(client, input.appId, "none");
		const message = `Launch token of app ${input.appId} is not cleared yet: its removal is only staged. Apply each CVM's draft, then run clear again.`;
		const details = {
			app_id: input.appId,
			cleared: false,
			preview: outcome.preview,
			stage: outcome.staged,
		};
		if (isInJsonMode()) {
			if (!reportFailed(context, input.appId, outcome.final, details)) {
				context.fail(message, details);
			}
			return 1;
		}
		await printStageOutcome(
			context,
			client,
			input.appId,
			"none",
			outcome,
			`phala apps launch-token clear ${input.appId}`,
		);
		reportFailed(context, input.appId, outcome.final, details);
		logger.warn(message);
		return 1;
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
