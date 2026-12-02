import { safeGetCredential } from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClientWithAuth } from "@/src/lib/client";
import { ApprovalFlow } from "@/src/lib/mcp/approval";
import { formatToolError } from "@/src/lib/mcp/format";
import { createToolHost } from "@/src/lib/mcp/host";
import {
	DEFAULT_OPENAPI_URL,
	catalogHasScopes,
	loadScopeCatalog,
	type ScopeCatalog,
} from "@/src/lib/mcp/scopes";
import { serveMcpOverStdio } from "@/src/lib/mcp/stdio-server";
import {
	mcpCommandMeta,
	mcpCommandSchema,
	type McpCommandInput,
} from "./command";

/** Standard output carries the protocol, so every message here goes to stderr. */
function say(context: CommandContext, message: string): void {
	context.stderr.write(`phala mcp: ${message}\n`);
}

async function runMcpCommand(
	input: McpCommandInput,
	context: CommandContext,
): Promise<number> {
	const { client, auth } = await getClientWithAuth(context, {
		apiToken: input.apiToken,
	});
	if (!auth.apiKey && !auth.bearerToken) {
		say(context, 'not authenticated. Run "phala login" or pass --api-key.');
		return 1;
	}

	const credential = await safeGetCredential(client);
	if (!credential.success) {
		say(
			context,
			`could not read the credential: ${formatToolError(credential.error)}`,
		);
		return 1;
	}

	const openapiUrl =
		input.openapiUrl ?? context.env.PHALA_OPENAPI_URL ?? DEFAULT_OPENAPI_URL;
	let catalog: ScopeCatalog | undefined;
	try {
		catalog = await loadScopeCatalog(openapiUrl);
		if (!catalogHasScopes(catalog)) catalog = undefined;
	} catch (error) {
		say(
			context,
			`could not load the scope list from ${openapiUrl} (${
				error instanceof Error ? error.message : String(error)
			}).`,
		);
	}
	if (!catalog && credential.data.scope_mode === "scoped") {
		say(
			context,
			"every tool is listed because no scope list is available; the API still refuses what this key may not do.",
		);
	}

	const host = createToolHost({
		client,
		credential: credential.data,
		catalog,
		flow: new ApprovalFlow(client, { waitSeconds: input.approvalWait }),
		version: context.cli?.packageVersion ?? "0.0.0",
	});
	say(
		context,
		`serving ${host.listTools().length} tools as ${credential.data.principal.name} (${credential.data.kind}).`,
	);
	await serveMcpOverStdio(host, {
		input: context.stdin,
		output: context.stdout,
	});
	return 0;
}

export const mcpCommand = defineCommand({
	path: ["mcp"],
	meta: mcpCommandMeta,
	schema: mcpCommandSchema,
	handler: runMcpCommand,
});

export default mcpCommand;
