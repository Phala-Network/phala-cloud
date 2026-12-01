import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import {
	type CvmDraft,
	type CvmIdInput,
	CvmIdSchema,
	PhalaCloudError,
	confirmCvmPatch,
	getCvmDraft,
	getCvmGpuStatus,
	getCvmInfo,
	patchCvm,
	stageCvmDraft,
} from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { type CliApiClient, getClient } from "@/src/lib/client";
import {
	GPU_POLICY_PRESET_NAMES,
	type GpuPolicy,
	describeGpuPolicy,
	gpuPolicyConfiguration,
	gpuPolicyEquals,
	gpuPolicyPreset,
	gpuPolicyTradeOffs,
	osSupportsRequirements,
	parseGpuPolicyJson,
	readDeclaredGpuPolicy,
	readGpuPolicyFile,
} from "@/src/lib/gpu-policy";
import { runTwoPhaseComposeUpdate } from "@/src/lib/on-chain-update";
import { waitForCvmOperation } from "@/src/utils/cvms";
import {
	acceptedCvmOperationWaitError,
	waitForAcceptedCvmOperation,
} from "@/src/utils/finality";
import {
	type GpuPolicySetInput,
	type GpuPolicyWriteInput,
	gpuPolicyGroup,
	resetMeta,
	resetSchema,
	setMeta,
	setSchema,
	showMeta,
	showSchema,
} from "./command";

const OPERATION_TIMEOUT_MS = 300_000;

function targetOf(context: CommandContext): CvmIdInput {
	if (!context.cvmId)
		throw new Error(
			"Pass --cvm-id <id>, link this project with phala link, or use --interactive.",
		);
	return context.cvmId;
}

async function readState(client: CliApiClient, target: CvmIdInput) {
	const cvm = await getCvmInfo(client, { ...target, include_compose: true });
	if (!cvm.vm_uuid)
		throw new Error("Phala Cloud did not return the CVM's VM UUID.");
	return {
		cvm,
		vmUuid: cvm.vm_uuid,
		policy: readDeclaredGpuPolicy(cvm.compose_file),
	};
}

function isNotFound(error: unknown): boolean {
	return error instanceof PhalaCloudError && error.status === 404;
}

type StagedChange = {
	entry_id: string;
	staged_by: string;
	staged_at: string;
	/** The policy object the entry sends, or null when it resets the policy. */
	gpu_policy: GpuPolicy | null;
};

async function readStagedChanges(
	client: CliApiClient,
	cvmId: string,
): Promise<StagedChange[]> {
	let draft: CvmDraft;
	try {
		draft = await getCvmDraft(client, { id: cvmId });
	} catch (error) {
		if (isNotFound(error)) return [];
		throw error;
	}
	const staged: StagedChange[] = [];
	for (const entry of draft.entries) {
		const compose = entry.patch.compose as
			| { requirements?: Record<string, unknown> | null }
			| undefined;
		const requirements = compose?.requirements;
		if (
			requirements &&
			typeof requirements === "object" &&
			"gpu_policy" in requirements
		) {
			staged.push({
				entry_id: entry.id,
				staged_by: entry.username,
				staged_at: entry.staged_at,
				gpu_policy: requirements.gpu_policy as GpuPolicy | null,
			});
		}
	}
	return staged;
}

const show = defineCommand({
	path: [...gpuPolicyGroup.path, "show"],
	meta: showMeta,
	schema: showSchema,
	handler: async (input, context) => {
		try {
			const client = await getClient(context);
			const { cvm, vmUuid, policy } = await readState(
				client,
				targetOf(context),
			);
			const { cvmId } = CvmIdSchema.parse(targetOf(context));
			let observed: Array<{ slot: string; cc_mode: string }> | null = null;
			try {
				observed = (await getCvmGpuStatus(client, { cvmId })).observed;
			} catch (error) {
				if (!isNotFound(error)) throw error;
			}
			const staged = await readStagedChanges(client, cvmId);
			const osName = cvm.os?.name ?? null;
			const osSupported = osSupportsRequirements(
				`${cvm.os?.name ?? ""} ${cvm.os?.version ?? ""}`,
			);
			const expectedMode = cvm.gpu?.cc_mode.expected ?? null;
			const configuration = gpuPolicyConfiguration(policy);

			if (input.json) {
				context.success({
					name: cvm.name,
					vm_uuid: vmUuid,
					gpu_policy: policy ?? null,
					gpu_policy_declared: policy !== undefined,
					configuration,
					expected_cc_mode: expectedMode,
					observed_cc_mode: observed,
					os_image: osName,
					os_supports_gpu_policy: osSupported ?? null,
					staged_changes: staged,
				});
				return 0;
			}
			const lines = [
				cvm.name,
				`VM UUID: ${vmUuid}`,
				`GPU policy: ${policy === undefined ? "not set" : JSON.stringify(policy)}`,
				`Configuration: ${describeGpuPolicy(policy)}`,
				`Expected GPU mode: ${expectedMode ?? "unavailable (not a GPU CVM)"}`,
			];
			if (observed === null) lines.push("Observed GPU mode: unavailable");
			else if (observed.length === 0) lines.push("Observed GPU mode: no GPUs");
			else {
				lines.push("Observed GPU mode:");
				for (const gpu of observed) lines.push(`  ${gpu.slot}: ${gpu.cc_mode}`);
			}
			lines.push(
				`OS image: ${osName ?? "unavailable"}${
					osSupported === undefined
						? ""
						: osSupported
							? " (supports GPU policy)"
							: " (GPU policy needs dstack 0.6.0 or later)"
				}`,
			);
			if (staged.length === 0) lines.push("Staged GPU policy changes: none");
			else {
				lines.push("Staged GPU policy changes:");
				for (const change of staged)
					lines.push(
						`  ${change.entry_id} by ${change.staged_by} at ${change.staged_at}: ${
							change.gpu_policy === null
								? "reset to the default policy"
								: JSON.stringify(change.gpu_policy)
						}`,
					);
				lines.push("Apply staged changes with phala cvms draft apply.");
			}
			context.stdout.write(`${lines.join("\n")}\n`);
			return 0;
		} catch (error) {
			context.failWithError(error, { operation: "Read GPU policy" });
			return 1;
		}
	},
});

async function confirmPrompt(
	context: CommandContext,
	message: string,
): Promise<boolean> {
	const prompt = createInterface({
		input: context.stdin,
		output: context.stderr,
	});
	try {
		return /^(y|yes)$/i.test(
			(await prompt.question(`${message} [y/N] `)).trim(),
		);
	} finally {
		prompt.close();
	}
}

async function readStdin(context: CommandContext): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of context.stdin) chunks.push(Buffer.from(chunk));
	return Buffer.concat(chunks).toString("utf8");
}

/** The policy to send: an object replaces the stored policy, null resets it. */
type PolicyChange = { policy: GpuPolicy | null } | "resume";

async function writePolicy(
	input: GpuPolicyWriteInput,
	context: CommandContext,
	change: PolicyChange,
	options: { readsStdin?: boolean } = {},
): Promise<number> {
	const command =
		change !== "resume" && change.policy === null ? "reset" : "set";
	try {
		const resuming = change === "resume";
		if (Boolean(input.composeHash) !== Boolean(input.transactionHash))
			throw new Error(
				"Pass --compose-hash and --transaction-hash together to confirm a prepared update.",
			);
		if (resuming && !input.composeHash)
			throw new Error(
				"Pass a preset, --file or --stdin, or --compose-hash and --transaction-hash to confirm a prepared update.",
			);
		if (resuming && input.prepareOnly)
			throw new Error("Confirm the prepared update without --prepare-only.");
		if (input.stage && (input.prepareOnly || input.composeHash || input.wait))
			throw new Error(
				"--stage only stages the change. Do not combine it with --prepare-only, --compose-hash, --transaction-hash or --wait.",
			);

		const target = targetOf(context);
		const client = await getClient(context);
		const { cvm, vmUuid, policy: before } = await readState(client, target);
		const after = resuming ? undefined : (change.policy ?? undefined);

		if (!resuming && gpuPolicyEquals(before, after)) {
			if (input.json)
				context.success({
					status: "no_change",
					vm_uuid: vmUuid,
					gpu_policy: before ?? null,
				});
			else
				context.stdout.write(
					"The CVM already has this GPU policy. No change made.\n",
				);
			return 0;
		}

		context.stderr.write(`${cvm.name}\nVM UUID: ${vmUuid}\n`);
		if (resuming)
			context.stderr.write(
				`Resume the prepared update for compose hash ${input.composeHash}. Its saved policy will be applied.\n`,
			);
		else {
			context.stderr.write(
				`Before: ${describeGpuPolicy(before)}\nAfter: ${describeGpuPolicy(after)}\n`,
			);
			for (const line of gpuPolicyTradeOffs(after))
				context.stderr.write(`${line}\n`);
		}
		context.stderr.write(
			input.stage
				? "Nothing is applied yet. Applying the draft restarts a running CVM; a stopped CVM stays stopped.\n"
				: "A running CVM restarts. A stopped CVM stays stopped. On-chain KMS can require a transaction and a wait for finality.\n",
		);

		const interactive =
			!options.readsStdin &&
			!input.json &&
			context.stdin.isTTY === true &&
			context.stderr.isTTY === true;
		if (!input.yes) {
			if (!interactive)
				throw new Error(
					"Pass --yes to confirm this policy update in noninteractive mode.",
				);
			if (!(await confirmPrompt(context, "Continue with this policy update?")))
				return 1;
		}

		const compose = {
			requirements: { gpu_policy: resuming ? undefined : change.policy },
		};

		if (input.stage) {
			const draft = await stageCvmDraft(client, { uuid: vmUuid, compose });
			const next = `phala cvms draft apply ${vmUuid}`;
			if (input.json)
				context.success({
					status: "staged",
					vm_uuid: vmUuid,
					gpu_policy: after ?? null,
					preview_compose_hash: draft.preview_compose_hash,
					staged_entries: draft.entries.length,
					next_command: next,
				});
			else
				context.stdout.write(
					`Staged the GPU policy change. Preview compose hash: ${draft.preview_compose_hash}\nApply it with: ${next}\n`,
				);
			return 0;
		}

		const outcome = await runTwoPhaseComposeUpdate({
			phase1: () =>
				patchCvm(client, {
					uuid: vmUuid,
					compose,
					prepareOnly: input.prepareOnly,
				}),
			phase2: (composeHash, transactionHash) =>
				confirmCvmPatch(client, { uuid: vmUuid, composeHash, transactionHash }),
			options: {
				...input,
				privateKey: input.privateKey ?? context.env.PRIVATE_KEY,
				rpcUrl: input.rpcUrl ?? context.env.ETH_RPC_URL,
			},
			followUpLines: (composeHash) => [
				`  phala gpu-policy ${command} --cvm-id ${vmUuid} --yes --compose-hash ${composeHash} --transaction-hash <tx-hash>`,
			],
			stdout: context.stdout,
		});
		if (!("correlationId" in outcome)) return 0;
		if (input.prepareOnly && outcome.status !== "no_change") {
			context.stderr.write(
				"The API accepted this update without a separate on-chain registration step. --prepare-only did not defer it.\n",
			);
		}
		const correlationId = outcome.correlationId;
		if (input.wait && correlationId) {
			if (outcome.finalityWait) {
				await waitForAcceptedCvmOperation(
					client,
					vmUuid,
					{
						correlation_id: correlationId,
						finality_wait: outcome.finalityWait,
					},
					{ onProgress: (message) => context.stderr.write(`${message}\n`) },
				);
			} else {
				try {
					await waitForCvmOperation(
						client,
						vmUuid,
						correlationId,
						OPERATION_TIMEOUT_MS,
					);
				} catch (error) {
					throw acceptedCvmOperationWaitError(error, vmUuid, correlationId);
				}
			}
		}
		const waited = input.wait && Boolean(correlationId);
		if (input.json)
			context.success({
				vm_uuid: vmUuid,
				status: waited ? "completed" : (outcome.status ?? "in_progress"),
				correlation_id: correlationId || null,
				finality_wait: input.wait ? null : (outcome.finalityWait ?? null),
				gpu_policy: resuming ? undefined : (after ?? null),
			});
		else if (outcome.status === "no_change")
			context.stdout.write("No policy change was needed.\n");
		else {
			context.stdout.write(
				`GPU policy update ${waited ? "completed" : outcome.finalityWait ? "accepted; waiting for on-chain finality" : "accepted"}.\n`,
			);
			if (correlationId)
				context.stdout.write(`Operation ID: ${correlationId}\n`);
			if (cvm.status === "stopped")
				context.stdout.write(
					`The CVM is stopped and stays stopped. Start it with: phala cvms start ${vmUuid}\n`,
				);
			if (!waited)
				context.stdout.write(
					`Check the result with phala gpu-policy show --cvm-id ${vmUuid}.\n`,
				);
		}
		return 0;
	} catch (error) {
		context.failWithError(error, { operation: "Change GPU policy" });
		return 1;
	}
}

async function policyFromSource(
	input: GpuPolicySetInput,
	context: CommandContext,
): Promise<{ change: PolicyChange; readsStdin: boolean }> {
	const readsStdin = input.stdin || input.file === "-";
	const sources = [
		input.preset !== undefined,
		input.file !== undefined,
		input.stdin,
	].filter(Boolean).length;
	if (input.stdin && input.file !== undefined)
		throw new Error("--stdin cannot be combined with --file.");
	if (sources === 0) return { change: "resume", readsStdin: false };
	if (sources > 1)
		throw new Error("Use exactly one of a preset, --file or --stdin.");
	if (input.composeHash)
		throw new Error(
			"Confirm the prepared update without a preset, --file or --stdin.",
		);
	if (input.preset !== undefined)
		return { change: { policy: gpuPolicyPreset(input.preset) }, readsStdin };
	if (readsStdin) {
		if (!input.yes)
			throw new Error(
				"--stdin and --file - take over stdin, so there is no prompt. Pass --yes to confirm.",
			);
		return {
			change: { policy: parseGpuPolicyJson(await readStdin(context), "stdin") },
			readsStdin,
		};
	}
	return {
		change: {
			policy: readGpuPolicyFile(resolve(context.cwd, input.file ?? "")),
		},
		readsStdin,
	};
}

const set = defineCommand({
	path: [...gpuPolicyGroup.path, "set"],
	meta: setMeta,
	schema: setSchema,
	handler: async (input, context) => {
		let resolved: Awaited<ReturnType<typeof policyFromSource>>;
		try {
			resolved = await policyFromSource(input, context);
			if (resolved.change === "resume" && !input.composeHash)
				throw new Error(
					`Pass a preset (${GPU_POLICY_PRESET_NAMES.join(" or ")}), --file or --stdin.`,
				);
		} catch (error) {
			context.failWithError(error, { operation: "Change GPU policy" });
			return 1;
		}
		return writePolicy(input, context, resolved.change, {
			readsStdin: resolved.readsStdin,
		});
	},
});

const reset = defineCommand({
	path: [...gpuPolicyGroup.path, "reset"],
	meta: resetMeta,
	schema: resetSchema,
	handler: (input, context) =>
		writePolicy(
			input,
			context,
			input.composeHash ? "resume" : { policy: null },
		),
});

export const gpuPolicyCommands = {
	group: gpuPolicyGroup,
	commands: [show, set, reset],
};
