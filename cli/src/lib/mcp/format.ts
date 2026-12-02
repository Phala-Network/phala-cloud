import {
	ErrorCodes,
	PhalaCloudError,
	ResourceError,
	formatErrorMessage,
} from "@phala/cloud";
import { ZodError } from "zod";

/** Render a successful result for the agent. */
export function formatToolData(data: unknown): string {
	if (data === undefined || data === null || data === "") return "Done.";
	return typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

function detailValue(error: ResourceError, field: string): string | undefined {
	const value = error.structuredDetails?.find(
		(item) => item.field === field,
	)?.value;
	return value === undefined || value === null ? undefined : String(value);
}

/** Render a failed call for the agent. */
export function formatToolError(error: unknown): string {
	if (error instanceof ZodError) {
		const issues = error.issues
			.map(
				(issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`,
			)
			.join("; ");
		return `Invalid arguments: ${issues}`;
	}
	if (error instanceof ResourceError && error.errorCode) {
		const hints = (error.suggestions ?? []).map((hint) => ` ${hint}`).join("");
		return `${formatErrorMessage(error)} [${error.errorCode}]${hints}`;
	}
	if (error instanceof PhalaCloudError) {
		return `${formatErrorMessage(error)} (HTTP ${error.status})`;
	}
	return error instanceof Error ? error.message : String(error);
}

/**
 * Explain a failure of the request that was sent again with an approval. The
 * approval is spent either way, so the message always says to ask again rather
 * than send it again.
 */
export function formatResendFailure(error: unknown): string {
	if (error instanceof ResourceError) {
		if (error.status === 409) {
			const first = detailValue(error, "first_request_id");
			return `This approval was already used by an earlier request${
				first ? ` (request ${first})` : ""
			}, so the operation was not sent again. Check the state of the resource before asking again.`;
		}
		if (error.errorCode === ErrorCodes.APPROVAL_REQUIRED) {
			return "The API asked for a new approval, so nothing ran. Call the tool again to start a new approval.";
		}
		if (error.status === 403 && error.errorCode?.startsWith("ERR-06-02")) {
			return `The API refused the approval: ${error.message}. Nothing ran. Call the tool again to ask for a new approval.`;
		}
	}
	return `The approved request failed: ${formatToolError(error)}. The approval is spent; call the tool again to ask for a new one.`;
}
