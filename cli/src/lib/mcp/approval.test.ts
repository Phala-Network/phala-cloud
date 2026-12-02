import { describe, expect, test } from "bun:test";
import {
	ApprovalRequiredError,
	type ApprovalStatusResponse,
	ResourceError,
} from "@phala/cloud";
import { ApprovalFlow, type ApprovalClient } from "./approval";
import type { McpCallContext } from "./stdio-server";

type Status = ApprovalStatusResponse["status"];

function approvalError(
	expiresAt = "2026-12-03T10:10:00.000Z",
): ApprovalRequiredError {
	return new ApprovalRequiredError("Approval required", {
		status: 428,
		statusText: "Precondition Required",
		errorCode: "ERR-06-019",
		approvalId: "apr_1",
		approvalUrl: "https://cloud.example.test/approvals/apr_1",
		pollUrl: "/api/v1/approvals/apr_1/status",
		expiresAt,
		sentRequest: {
			url: "http://x/api/v1/cvms/c1",
			method: "DELETE",
			headers: {},
		},
	});
}

function conflict(): ResourceError {
	return new ResourceError(
		"This approval was already used by an earlier request",
		{
			status: 409,
			statusText: "Conflict",
			errorCode: "ERR-06-022",
			structuredDetails: [{ field: "first_request_id", value: "req_9" }],
		},
	);
}

/** A fake clock that only moves when the flow sleeps. */
function harness(options: {
	statuses: Status[];
	waitSeconds?: number;
	resend?: () => Promise<unknown>;
	start?: string;
}) {
	let clock = Date.parse(options.start ?? "2026-12-03T10:00:00.000Z");
	const polls: string[] = [];
	const resends: ApprovalRequiredError[] = [];
	const notices: string[] = [];
	const statuses = [...options.statuses];
	const client: ApprovalClient = {
		async getApprovalStatus({ id }) {
			polls.push(id);
			const status =
				statuses.length > 1 ? (statuses.shift() as Status) : statuses[0];
			return { id, status, expires_at: "2026-12-03T10:10:00.000Z" };
		},
		async resendWithApproval(error) {
			resends.push(error);
			return options.resend ? options.resend() : { ok: true };
		},
	};
	const flow = new ApprovalFlow(client, {
		waitSeconds: options.waitSeconds ?? 300,
		now: () => clock,
		sleep: async (ms) => {
			clock += ms;
		},
	});
	const context: McpCallContext = {
		signal: new AbortController().signal,
		notify: (message) => notices.push(message),
	};
	return { flow, context, polls, resends, notices };
}

describe("ApprovalFlow", () => {
	test("tells the agent where to approve, polls, then runs the approved request once", async () => {
		const { flow, context, polls, resends, notices } = harness({
			statuses: ["pending", "pending", "approved"],
		});
		const error = approvalError();

		const result = await flow.begin(error, context);

		expect(notices[0]).toContain("https://cloud.example.test/approvals/apr_1");
		expect(notices[0]).toContain("2026-12-03T10:10:00.000Z");
		expect(polls).toEqual(["apr_1", "apr_1", "apr_1"]);
		expect(resends).toEqual([error]);
		expect(result.isError).toBeUndefined();
		expect(result.text).toContain('"ok": true');
	});

	test("reports a denial and runs nothing", async () => {
		const { flow, context, resends } = harness({
			statuses: ["pending", "denied"],
		});

		const result = await flow.begin(approvalError(), context);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("denied");
		expect(resends).toHaveLength(0);
	});

	test("reports an expired approval and runs nothing", async () => {
		const { flow, context, resends } = harness({ statuses: ["expired"] });

		const result = await flow.begin(approvalError(), context);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("expired");
		expect(resends).toHaveLength(0);
	});

	test("stops at the expiry time even if the server still says pending", async () => {
		const { flow, context, resends } = harness({
			statuses: ["pending"],
			waitSeconds: 3600,
			start: "2026-12-03T10:00:00.000Z",
		});

		const result = await flow.begin(
			approvalError("2026-12-03T10:01:00.000Z"),
			context,
		);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("expired");
		expect(resends).toHaveLength(0);
	});

	test("returns the approval id when the wait ends, and check_approval runs it once approved", async () => {
		const { flow, context, resends, polls } = harness({
			statuses: ["pending", "pending", "pending", "approved"],
			waitSeconds: 4,
		});
		const error = approvalError();

		const waiting = await flow.begin(error, context);

		expect(waiting.isError).toBe(true);
		expect(waiting.text).toContain("apr_1");
		expect(waiting.text).toContain(
			"https://cloud.example.test/approvals/apr_1",
		);
		expect(waiting.text).toContain("check_approval");
		expect(resends).toHaveLength(0);

		const resumed = await flow.resume("apr_1", context);

		expect(polls.length).toBeGreaterThan(2);
		expect(resends).toEqual([error]);
		expect(resumed.text).toContain('"ok": true');
		const again = await flow.resume("apr_1", context);
		expect(again.text).toContain("No pending approval");
		expect(resends).toHaveLength(1);
	});

	test("with a wait of zero returns at once without polling", async () => {
		const { flow, context, polls } = harness({
			statuses: ["approved"],
			waitSeconds: 0,
		});

		const result = await flow.begin(approvalError(), context);

		expect(polls).toHaveLength(0);
		expect(result.text).toContain("apr_1");
	});

	test("never sends again after a 409", async () => {
		const { flow, context, resends } = harness({
			statuses: ["approved"],
			resend: async () => {
				throw conflict();
			},
		});

		const result = await flow.begin(approvalError(), context);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("already used");
		expect(result.text).toContain("req_9");
		expect(resends).toHaveLength(1);
		const again = await flow.resume("apr_1", context);
		expect(again.text).toContain("No pending approval");
		expect(resends).toHaveLength(1);
	});

	test("does not send again after the approval does not match the request", async () => {
		const { flow, context, resends } = harness({
			statuses: ["approved"],
			resend: async () => {
				throw new ResourceError("This approval does not match the request", {
					status: 403,
					statusText: "Forbidden",
					errorCode: "ERR-06-020",
				});
			},
		});

		const result = await flow.begin(approvalError(), context);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("Nothing ran");
		expect(resends).toHaveLength(1);
		expect((await flow.resume("apr_1", context)).text).toContain(
			"No pending approval",
		);
	});

	test("says so when the approval is already consumed", async () => {
		const { flow, context, resends } = harness({ statuses: ["consumed"] });

		const result = await flow.begin(approvalError(), context);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("already used");
		expect(resends).toHaveLength(0);
	});

	test("an unknown approval id is reported, not guessed", async () => {
		const { flow, context } = harness({ statuses: ["approved"] });

		const result = await flow.resume("apr_unknown", context);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("apr_unknown");
	});
});
