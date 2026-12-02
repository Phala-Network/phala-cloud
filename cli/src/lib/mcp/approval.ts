/**
 * Waiting for a human to approve a request, then running it.
 *
 * A credential can hold a scope in `approve` mode. A request that needs it is
 * refused with `ApprovalRequiredError`. This flow tells the agent where the
 * person approves (the Phala Cloud console), polls until the approval is
 * decided, and sends the very same request again with the approval attached.
 *
 * Nothing here can approve: approval happens only in the console, by a person.
 */

import type {
	ApprovalRequiredError,
	ApprovalStatusResponse,
} from "@phala/cloud";
import { formatResendFailure, formatToolData, formatToolError } from "./format";
import type { McpCallContext, McpToolResult } from "./stdio-server";

/** The part of the SDK client this flow uses. */
export interface ApprovalClient {
	getApprovalStatus(request: { id: string }): Promise<ApprovalStatusResponse>;
	resendWithApproval(error: ApprovalRequiredError): Promise<unknown>;
}

export interface ApprovalFlowOptions {
	/** How long one tool call waits for a decision. 0 returns at once. */
	readonly waitSeconds: number;
	readonly now?: () => number;
	/** Resolves after `ms`, or early when the signal aborts. */
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const FIRST_POLL_MS = 2_000;
const MAX_POLL_MS = 10_000;
const POLL_GROWTH = 1.5;

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();
		const timer = setTimeout(done, ms);
		function done() {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		}
		signal.addEventListener("abort", done, { once: true });
	});
}

export class ApprovalFlow {
	private readonly pending = new Map<string, ApprovalRequiredError>();
	private readonly now: () => number;
	private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

	constructor(
		private readonly client: ApprovalClient,
		private readonly options: ApprovalFlowOptions,
	) {
		this.now = options.now ?? Date.now;
		this.sleep = options.sleep ?? defaultSleep;
	}

	/** A tool call was refused for lack of approval: ask the person and wait. */
	async begin(
		error: ApprovalRequiredError,
		context: McpCallContext,
	): Promise<McpToolResult> {
		this.pending.set(error.approvalId, error);
		context.notify(
			`Waiting for a person to approve this in the Phala Cloud console: ${error.approvalUrl} (expires ${error.expiresAt}, approval id ${error.approvalId}).`,
		);
		return this.wait(error, context);
	}

	/** Pick up an approval an earlier call stopped waiting for. */
	async resume(
		approvalId: string,
		context: McpCallContext,
	): Promise<McpToolResult> {
		const error = this.pending.get(approvalId);
		if (!error) {
			return {
				isError: true,
				text: `No pending approval ${approvalId} is known to this server. It may have finished, or the server was restarted since it was requested. Call the original tool again to start a new approval.`,
			};
		}
		context.notify(
			`Still waiting for approval ${approvalId}: ${error.approvalUrl} (expires ${error.expiresAt}).`,
		);
		return this.wait(error, context);
	}

	private stillWaiting(error: ApprovalRequiredError): McpToolResult {
		return {
			isError: true,
			text: [
				"This operation is waiting for a person to approve it in the Phala Cloud console.",
				`Approval URL: ${error.approvalUrl}`,
				`Expires: ${error.expiresAt}`,
				`Approval id: ${error.approvalId}`,
				"Nothing has run yet. Once the person has approved, call check_approval with this approval id to run it.",
			].join("\n"),
		};
	}

	private async wait(
		error: ApprovalRequiredError,
		context: McpCallContext,
	): Promise<McpToolResult> {
		const expiresAt = Date.parse(error.expiresAt);
		const waitUntil = this.now() + this.options.waitSeconds * 1000;
		const deadline = Number.isNaN(expiresAt)
			? waitUntil
			: Math.min(waitUntil, expiresAt);
		if (this.options.waitSeconds <= 0) return this.stillWaiting(error);

		let interval = FIRST_POLL_MS;
		while (!context.signal.aborted) {
			let status: ApprovalStatusResponse["status"];
			try {
				status = (await this.client.getApprovalStatus({ id: error.approvalId }))
					.status;
			} catch (failure) {
				return {
					isError: true,
					text: `Could not read the approval status: ${formatToolError(failure)}. The approval id is ${error.approvalId}; call check_approval to try again.`,
				};
			}
			switch (status) {
				case "approved":
					return this.execute(error);
				case "denied":
					this.pending.delete(error.approvalId);
					return {
						isError: true,
						text: "A person denied this request in the Phala Cloud console. Nothing ran. Do not ask again unless the person wants it.",
					};
				case "expired":
					this.pending.delete(error.approvalId);
					return {
						isError: true,
						text: "The approval request expired before anyone approved it. Nothing ran. Call the tool again to ask for a new approval.",
					};
				case "consumed":
					this.pending.delete(error.approvalId);
					return {
						isError: true,
						text: "This approval was already used by an earlier request, so the operation was not sent again. Check the state of the resource before asking again.",
					};
				case "pending":
					break;
			}
			const remaining = deadline - this.now();
			if (remaining <= 0) {
				if (!Number.isNaN(expiresAt) && this.now() >= expiresAt) {
					this.pending.delete(error.approvalId);
					return {
						isError: true,
						text: "The approval request expired before anyone approved it. Nothing ran. Call the tool again to ask for a new approval.",
					};
				}
				return this.stillWaiting(error);
			}
			await this.sleep(Math.min(interval, remaining), context.signal);
			interval = Math.min(interval * POLL_GROWTH, MAX_POLL_MS);
		}
		return this.stillWaiting(error);
	}

	/** Send the approved request once. The approval is spent whatever happens. */
	private async execute(error: ApprovalRequiredError): Promise<McpToolResult> {
		this.pending.delete(error.approvalId);
		try {
			const data = await this.client.resendWithApproval(error);
			return { text: formatToolData(data) };
		} catch (failure) {
			return { isError: true, text: formatResendFailure(failure) };
		}
	}
}
