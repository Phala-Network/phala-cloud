import { ApprovalRequiredError, type CredentialInfo } from "@phala/cloud";
import type { CliApiClient } from "@/src/lib/client";
import type { ApprovalFlow } from "./approval";
import { formatToolData, formatToolError } from "./format";
import {
	type ScopeCatalog,
	describeFieldScopes,
	operationAvailability,
	operationKey,
} from "./scopes";
import type {
	McpCallContext,
	McpToolDescriptor,
	McpToolHost,
	McpToolResult,
} from "./stdio-server";
import { MCP_TOOLS, type McpTool } from "./tools";

export const CHECK_APPROVAL_TOOL = "check_approval";

const NEEDS_APPROVAL =
	"Needs human approval in the Phala Cloud console: a person must approve each call there before it runs. The call waits for the decision.";
const DESTRUCTIVE =
	"Destructive: this cannot be undone. Only use it when the user asked for it.";

interface ExposedTool {
	readonly tool: McpTool;
	readonly descriptor: McpToolDescriptor;
}

export interface McpHostOptions {
	readonly client: CliApiClient;
	readonly credential: CredentialInfo;
	/** Scopes of every operation. Without it no tool is hidden or marked. */
	readonly catalog?: ScopeCatalog;
	readonly flow: ApprovalFlow;
	readonly version: string;
	readonly tools?: readonly McpTool[];
}

function describeTool(
	tool: McpTool,
	needsApproval: boolean,
	fieldNotes: readonly string[],
): string {
	return [
		tool.description,
		...(tool.destructive ? [DESTRUCTIVE] : []),
		...fieldNotes,
		...(needsApproval ? [NEEDS_APPROVAL] : []),
	].join(" ");
}

/** The tools a credential can call, each described for it. */
export function exposeTools(
	credential: CredentialInfo,
	catalog: ScopeCatalog | undefined,
	tools: readonly McpTool[] = MCP_TOOLS,
): ExposedTool[] {
	const exposed: ExposedTool[] = [];
	for (const tool of tools) {
		const operation = catalog?.get(operationKey(tool.method, tool.path));
		const availability = operationAvailability(credential, operation);
		if (availability === "unavailable") continue;
		exposed.push({
			tool,
			descriptor: {
				name: tool.name,
				description: describeTool(
					tool,
					availability === "approve",
					describeFieldScopes(credential, operation),
				),
				inputSchema: tool.inputSchema,
				annotations: {
					readOnlyHint: tool.readOnly,
					destructiveHint: tool.destructive,
					openWorldHint: true,
				},
			},
		});
	}
	return exposed;
}

const CHECK_APPROVAL_DESCRIPTOR: McpToolDescriptor = {
	name: CHECK_APPROVAL_TOOL,
	description:
		"Resume waiting for an approval a person has not decided yet. Pass the approval id a tool returned. Once the person approves it in the Phala Cloud console, the original operation runs and its result is returned. It cannot approve anything.",
	inputSchema: {
		type: "object",
		properties: {
			approval_id: {
				type: "string",
				description: "The approval id returned by the tool that is waiting.",
			},
		},
		required: ["approval_id"],
		additionalProperties: false,
	},
	annotations: {
		readOnlyHint: false,
		destructiveHint: false,
		openWorldHint: true,
	},
};

export function createToolHost(options: McpHostOptions): McpToolHost {
	const exposed = exposeTools(
		options.credential,
		options.catalog,
		options.tools,
	);
	const byName = new Map(exposed.map((entry) => [entry.tool.name, entry.tool]));

	return {
		serverInfo: { name: "phala", version: options.version },
		listTools: () => [
			...exposed.map((entry) => entry.descriptor),
			CHECK_APPROVAL_DESCRIPTOR,
		],
		async callTool(name, args, context): Promise<McpToolResult> {
			if (name === CHECK_APPROVAL_TOOL) {
				const id = args.approval_id;
				if (typeof id !== "string" || id.length === 0) {
					return { isError: true, text: "approval_id is required." };
				}
				return options.flow.resume(id, context);
			}
			const tool = byName.get(name);
			if (!tool) return { isError: true, text: `Unknown tool: ${name}` };
			return runTool(options, tool, args, context);
		},
	};
}

async function runTool(
	options: McpHostOptions,
	tool: McpTool,
	args: Record<string, unknown>,
	context: McpCallContext,
): Promise<McpToolResult> {
	try {
		return { text: formatToolData(await tool.call(options.client, args)) };
	} catch (error) {
		if (error instanceof ApprovalRequiredError) {
			return options.flow.begin(error, context);
		}
		return { isError: true, text: formatToolError(error) };
	}
}
