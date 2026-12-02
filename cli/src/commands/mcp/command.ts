import { z } from "zod";
import { commonAuthOptions } from "@/src/core/common-flags";
import type { CommandMeta } from "@/src/core/types";

export const DEFAULT_APPROVAL_WAIT_SECONDS = 300;

export const mcpCommandMeta: CommandMeta = {
	name: "mcp",
	category: "advanced",
	description:
		"Run a local MCP server over stdio so an AI agent can manage your CVMs",
	stability: "stable",
	options: [
		...commonAuthOptions,
		{
			name: "approval-wait",
			description: `Seconds a tool call waits for a person to approve it in the console (default ${DEFAULT_APPROVAL_WAIT_SECONDS}, 0 to return at once)`,
			type: "number",
			target: "approvalWait",
			argumentName: "seconds",
			group: "advanced",
		},
		{
			name: "openapi-url",
			description:
				"OpenAPI document that lists the scopes each operation needs (default: the published Phala Cloud API document)",
			type: "string",
			target: "openapiUrl",
			argumentName: "url",
			group: "advanced",
		},
	],
	examples: [
		{
			name: "Start the server with your logged-in credential",
			value: "phala mcp",
		},
		{
			name: "Use an API key and wait up to ten minutes for approvals",
			value: "phala mcp --api-key phak_... --approval-wait 600",
		},
	],
};

export const mcpCommandSchema = z.object({
	apiToken: z.string().optional(),
	approvalWait: z.number().int().min(0).default(DEFAULT_APPROVAL_WAIT_SECONDS),
	openapiUrl: z.string().optional(),
});

export type McpCommandInput = z.infer<typeof mcpCommandSchema>;
