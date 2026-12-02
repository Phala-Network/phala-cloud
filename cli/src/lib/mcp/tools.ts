/**
 * The tools `phala mcp` can offer.
 *
 * Each tool wraps one SDK action and takes that action's own request schema
 * as its input schema, so the two cannot drift apart. The method and path say
 * which API operation the tool calls; they are only used to look up the scopes
 * that operation needs.
 */

import {
	CvmIdObjectSchema,
	CvmIdSchema,
	GetCvmInfoRequestSchema,
	GetCvmListRequestSchema,
	GetAppInfoRequestSchema,
	GetAppListRequestSchema,
	GetAppCvmsRequestSchema,
	CommitCvmProvisionRequestSchema,
	PatchCvmRequestSchema,
	ProvisionCvmRequestSchema,
	RestartCvmRequestSchema,
	deleteCvm,
	encryptEnvVars,
	fetchCvmLogs,
	getAppCvms,
	getAppInfo,
	getAppList,
	getCvmInfo,
	getCvmList,
	getCvmState,
	getCvmStats,
	patchCvm,
	provisionCvm,
	commitCvmProvision,
	restartCvm,
	shutdownCvm,
	startCvm,
	stopCvm,
	updateCvmEnvs,
	type CvmIdInput,
} from "@phala/cloud";
import { z } from "zod";
import { getEncryptPubkey } from "@/src/commands/envs/get-encrypt-pubkey";
import type { CliApiClient } from "@/src/lib/client";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface McpTool {
	readonly name: string;
	readonly description: string;
	/** The API operation the tool calls, as it appears in the OpenAPI document. */
	readonly method: HttpMethod;
	readonly path: string;
	readonly readOnly: boolean;
	readonly destructive: boolean;
	/** JSON Schema of the tool's arguments. */
	readonly inputSchema: Record<string, unknown>;
	call(client: CliApiClient, args: unknown): Promise<unknown>;
}

interface ToolSpec<Schema extends z.ZodType> {
	readonly name: string;
	readonly description: string;
	readonly method: HttpMethod;
	readonly path: string;
	readonly destructive?: boolean;
	readonly schema: Schema;
	readonly run: (
		client: CliApiClient,
		args: z.input<Schema>,
	) => Promise<unknown>;
}

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
	const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
		io: "input",
		unrepresentable: "any",
	}) as Record<string, unknown>;
	return rest;
}

function defineTool<Schema extends z.ZodType>(spec: ToolSpec<Schema>): McpTool {
	return {
		name: spec.name,
		description: spec.description,
		method: spec.method,
		path: spec.path,
		readOnly: spec.method === "GET",
		destructive: spec.destructive === true,
		inputSchema: toJsonSchema(spec.schema),
		async call(client, args) {
			const checked = spec.schema.safeParse(args);
			if (!checked.success) throw checked.error;
			// Actions validate their own input, so they get the arguments as given.
			return spec.run(client, args as z.input<Schema>);
		},
	};
}

const CVM_IDENTIFIER =
	"Identify the CVM with one of id, uuid, app_id, instance_id or name.";

const EnvUpdateSchema = CvmIdObjectSchema.extend({
	env: z
		.record(z.string(), z.string())
		.describe(
			"Environment variables to set, as { NAME: value }. They replace the current set and are sent encrypted.",
		),
}).refine(
	(data) =>
		Boolean(
			data.id || data.uuid || data.app_id || data.instance_id || data.name,
		),
	{ message: "One of id, uuid, app_id, instance_id, or name must be provided" },
);

const LogsSchema = CvmIdObjectSchema.extend({
	channel: z
		.enum(["container", "serial", "stdout", "stderr"])
		.default("container")
		.describe(
			"container: output of a container. serial, stdout, stderr: the CVM's own channels.",
		),
	container: z
		.string()
		.optional()
		.describe("Container name. Leave out to read the first container."),
	tail: z
		.number()
		.int()
		.min(1)
		.max(5000)
		.default(200)
		.describe("Number of lines from the end."),
}).refine(
	(data) =>
		Boolean(
			data.id || data.uuid || data.app_id || data.instance_id || data.name,
		),
	{ message: "One of id, uuid, app_id, instance_id, or name must be provided" },
);

function cvmIdentifier(args: {
	id?: string;
	uuid?: string;
	app_id?: string;
	instance_id?: string;
	name?: string;
}): CvmIdInput {
	const { id, uuid, app_id, instance_id, name } = args;
	return { id, uuid, app_id, instance_id, name };
}

export const MCP_TOOLS: readonly McpTool[] = [
	defineTool({
		name: "list_cvms",
		description:
			"List the CVMs (confidential virtual machines) of the workspace, one page at a time, with optional filters.",
		method: "GET",
		path: "/cvms/paginated",
		schema: GetCvmListRequestSchema,
		run: (client, args) => getCvmList(client, args),
	}),
	defineTool({
		name: "get_cvm",
		description: `Show one CVM: status, resources, app id, endpoints. ${CVM_IDENTIFIER}`,
		method: "GET",
		path: "/cvms/{cvm_id}",
		schema: GetCvmInfoRequestSchema,
		run: (client, args) => getCvmInfo(client, args),
	}),
	defineTool({
		name: "get_cvm_state",
		description: `Show the current state of a CVM (running, stopped, boot progress). ${CVM_IDENTIFIER}`,
		method: "GET",
		path: "/cvms/{cvm_id}/state",
		schema: CvmIdSchema,
		run: (client, args) => getCvmState(client, args),
	}),
	defineTool({
		name: "get_cvm_stats",
		description: `Show CPU, memory and disk use of a CVM. ${CVM_IDENTIFIER}`,
		method: "GET",
		path: "/cvms/{cvm_id}/stats",
		schema: CvmIdSchema,
		run: (client, args) => getCvmStats(client, args),
	}),
	defineTool({
		name: "get_cvm_logs",
		description: `Read the last lines of a container's log or of a CVM channel. ${CVM_IDENTIFIER}`,
		method: "GET",
		path: "/cvms/{cvm_id}",
		schema: LogsSchema,
		run: (client, args) => {
			const channel = args.channel ?? "container";
			const source =
				channel === "container"
					? ({ type: "container", name: args.container } as const)
					: ({ type: "node", channel } as const);
			return fetchCvmLogs(client, cvmIdentifier(args), source, {
				tail: args.tail ?? 200,
				ansi: false,
			});
		},
	}),
	defineTool({
		name: "list_apps",
		description: "List the apps of the workspace.",
		method: "GET",
		path: "/apps",
		schema: GetAppListRequestSchema,
		run: (client, args) => getAppList(client, args),
	}),
	defineTool({
		name: "get_app",
		description: "Show one app by its app id.",
		method: "GET",
		path: "/apps/{app_id}",
		schema: GetAppInfoRequestSchema,
		run: (client, args) => getAppInfo(client, args),
	}),
	defineTool({
		name: "list_app_cvms",
		description: "List the CVMs that run an app, by its app id.",
		method: "GET",
		path: "/apps/{app_id}/cvms",
		schema: GetAppCvmsRequestSchema,
		run: (client, args) => getAppCvms(client, args),
	}),
	defineTool({
		name: "provision_cvm",
		description:
			"First step of creating a CVM: check a compose file and the requested resources, and get a commit token. Nothing is created until commit_cvm_provision.",
		method: "POST",
		path: "/cvms",
		schema: ProvisionCvmRequestSchema,
		run: (client, args) => provisionCvm(client, args),
	}),
	defineTool({
		name: "commit_cvm_provision",
		description:
			"Second step of creating a CVM: create it from the commit token of provision_cvm. This starts billing.",
		method: "POST",
		path: "/cvms",
		schema: CommitCvmProvisionRequestSchema,
		run: (client, args) => commitCvmProvision(client, args),
	}),
	defineTool({
		name: "update_cvm",
		description: `Change a CVM: its compose file, resources, visibility or settings. Set prepareOnly to check a change without applying it. ${CVM_IDENTIFIER}`,
		method: "PATCH",
		path: "/cvms/{cvm_id}",
		schema: PatchCvmRequestSchema,
		run: (client, args) => patchCvm(client, args),
	}),
	defineTool({
		name: "update_cvm_envs",
		description: `Replace the encrypted environment variables of a CVM. If the set of variable names changes on an on-chain KMS, the compose hash must be registered on-chain first, which this tool cannot do. ${CVM_IDENTIFIER}`,
		method: "PATCH",
		path: "/cvms/{cvm_id}/envs",
		schema: EnvUpdateSchema,
		run: async (client, args) => {
			const cvm = await getCvmInfo(client, cvmIdentifier(args));
			const envs = Object.entries(args.env).map(([key, value]) => ({
				key,
				value,
			}));
			const encryptedEnv = await encryptEnvVars(
				envs,
				await getEncryptPubkey(client, cvm),
			);
			const result = await updateCvmEnvs(client, {
				id: cvm.id,
				encrypted_env: encryptedEnv,
				env_keys: envs.map((env) => env.key),
			});
			if ("correlation_id" in result) return result;
			return {
				...result,
				note: "The set of variable names changed on an on-chain KMS. Register the compose hash on-chain with `phala envs update`, which needs a wallet key.",
			};
		},
	}),
	defineTool({
		name: "start_cvm",
		description: `Start a stopped CVM. ${CVM_IDENTIFIER}`,
		method: "POST",
		path: "/cvms/{cvm_id}/start",
		schema: CvmIdSchema,
		run: (client, args) => startCvm(client, args),
	}),
	defineTool({
		name: "shutdown_cvm",
		description: `Shut a CVM down gracefully. ${CVM_IDENTIFIER}`,
		method: "POST",
		path: "/cvms/{cvm_id}/shutdown",
		schema: CvmIdSchema,
		run: (client, args) => shutdownCvm(client, args),
	}),
	defineTool({
		name: "stop_cvm",
		description: `Force-stop a CVM at once, like pulling the power plug. Use shutdown_cvm for a graceful stop. ${CVM_IDENTIFIER}`,
		method: "POST",
		path: "/cvms/{cvm_id}/stop",
		schema: CvmIdSchema,
		run: (client, args) => stopCvm(client, args),
	}),
	defineTool({
		name: "restart_cvm",
		description: `Restart a CVM. Set force to restart without a graceful shutdown. ${CVM_IDENTIFIER}`,
		method: "POST",
		path: "/cvms/{cvm_id}/restart",
		schema: RestartCvmRequestSchema,
		run: (client, args) => restartCvm(client, args),
	}),
	defineTool({
		name: "delete_cvm",
		description: `Delete a CVM and all its data. ${CVM_IDENTIFIER}`,
		method: "DELETE",
		path: "/cvms/{cvm_id}",
		destructive: true,
		schema: CvmIdSchema,
		run: (client, args) => deleteCvm(client, args),
	}),
];
