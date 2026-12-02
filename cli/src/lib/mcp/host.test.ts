import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createClient, type CredentialInfo } from "@phala/cloud";
import type { CliApiClient } from "@/src/lib/client";
import { ApprovalFlow } from "./approval";
import { CHECK_APPROVAL_TOOL, createToolHost, exposeTools } from "./host";
import { operationKey, parseScopeCatalog, type ScopeCatalog } from "./scopes";
import type { McpCallContext } from "./stdio-server";
import { MCP_TOOLS } from "./tools";

function credential(
	scopes: Array<[string, "allow" | "approve"]>,
	scopeMode: "legacy" | "scoped" = "scoped",
): CredentialInfo {
	return {
		kind: "api_key",
		workspace_id: "ws_1",
		principal: { type: "member", id: "usr_1", name: "agent" },
		scope_mode: scopeMode,
		scopes: scopes.map(([scope, mode]) => ({ scope, mode })),
		admin: false,
	};
}

/** What the API document says each curated tool needs. */
function catalog(): ScopeCatalog {
	const paths: Record<string, Record<string, unknown>> = {};
	const need = (method: string, path: string, scopes: string[]) => {
		paths[`/api/v1${path}`] = {
			...paths[`/api/v1${path}`],
			[method.toLowerCase()]: { "x-token-scopes": scopes },
		};
	};
	need("GET", "/cvms/paginated", ["cvms:read"]);
	need("GET", "/cvms/{cvm_id}", ["cvms:read"]);
	need("GET", "/cvms/{cvm_id}/state", ["cvms:read"]);
	need("GET", "/cvms/{cvm_id}/stats", ["cvms:read"]);
	need("GET", "/apps", ["apps:read"]);
	need("GET", "/apps/{app_id}", ["apps:read"]);
	need("GET", "/apps/{app_id}/cvms", ["apps:read"]);
	need("POST", "/cvms", ["cvms:write"]);
	need("PATCH", "/cvms/{cvm_id}", ["cvms:write"]);
	need("PATCH", "/cvms/{cvm_id}/envs", ["cvm_env:write"]);
	for (const action of ["start", "shutdown", "stop", "restart"]) {
		need("POST", `/cvms/{cvm_id}/${action}`, ["cvm_power:write"]);
	}
	need("DELETE", "/cvms/{cvm_id}", ["cvms_delete:write"]);
	return parseScopeCatalog({ paths });
}

const names = (exposed: ReturnType<typeof exposeTools>) =>
	exposed.map((entry) => entry.tool.name);

describe("exposeTools", () => {
	test("lists only the tools the credential can call", () => {
		const exposed = exposeTools(
			credential([
				["cvms:read", "allow"],
				["cvm_power:write", "allow"],
			]),
			catalog(),
		);

		expect(names(exposed)).toEqual([
			"list_cvms",
			"get_cvm",
			"get_cvm_state",
			"get_cvm_stats",
			"get_cvm_logs",
			"start_cvm",
			"shutdown_cvm",
			"stop_cvm",
			"restart_cvm",
		]);
	});

	test("a write scope also lists the read tools of its group", () => {
		const exposed = exposeTools(
			credential([["cvms:write", "allow"]]),
			catalog(),
		);

		expect(names(exposed)).toContain("get_cvm");
		expect(names(exposed)).toContain("update_cvm");
		expect(names(exposed)).not.toContain("delete_cvm");
	});

	test("marks tools whose scopes are held in approve mode", () => {
		const exposed = exposeTools(
			credential([
				["cvms:read", "allow"],
				["cvm_power:write", "approve"],
			]),
			catalog(),
		);
		const description = (name: string) =>
			exposed.find((entry) => entry.tool.name === name)?.descriptor
				.description ?? "";

		expect(description("stop_cvm")).toContain(
			"Needs human approval in the Phala Cloud console",
		);
		expect(description("get_cvm")).not.toContain("human approval");
	});

	test("says that destructive tools are destructive", () => {
		const exposed = exposeTools(
			credential([["cvms_delete:write", "approve"]]),
			catalog(),
		);
		const remove = exposed.find((entry) => entry.tool.name === "delete_cvm");

		expect(remove?.descriptor.description).toContain("Destructive");
		expect(remove?.descriptor.description).toContain("human approval");
		expect(remove?.descriptor.annotations?.destructiveHint).toBe(true);
		const reader = exposeTools(credential([], "legacy"), undefined).find(
			(entry) => entry.tool.name === "get_cvm",
		);
		expect(reader?.descriptor.annotations?.readOnlyHint).toBe(true);
		expect(reader?.descriptor.description).not.toContain("Destructive");
	});

	test("lists every tool for a legacy key and when no scope list is available", () => {
		expect(exposeTools(credential([], "legacy"), catalog())).toHaveLength(
			MCP_TOOLS.length,
		);
		expect(exposeTools(credential([]), undefined)).toHaveLength(
			MCP_TOOLS.length,
		);
	});

	test("every tool has a JSON Schema for object arguments", () => {
		for (const tool of MCP_TOOLS) {
			expect(tool.inputSchema.type).toBe("object");
			expect(tool.inputSchema.properties).toBeDefined();
		}
	});

	test("every tool names its operation the way the API document does", () => {
		for (const tool of MCP_TOOLS) {
			expect(tool.path.startsWith("/")).toBe(true);
			expect(tool.path.startsWith("/api/")).toBe(false);
			expect(operationKey(tool.method, tool.path)).toBe(
				`${tool.method} ${tool.path}`,
			);
		}
	});
});

describe("createToolHost", () => {
	test("has no tool that approves anything", () => {
		const host = createToolHost({
			client: createClient({
				apiKey: "k",
				baseURL: "http://127.0.0.1:1/api/v1",
			}) as CliApiClient,
			credential: credential([], "legacy"),
			flow: new ApprovalFlow({} as never, { waitSeconds: 0 }),
			version: "test",
		});
		const listed = host.listTools().map((tool) => tool.name);

		expect(listed).toContain(CHECK_APPROVAL_TOOL);
		expect(listed.filter((name) => /approv/i.test(name))).toEqual([
			CHECK_APPROVAL_TOOL,
		]);
		expect(
			listed.filter((name) => /grant|allow|decide|deny/i.test(name)),
		).toEqual([]);
		for (const tool of host.listTools()) {
			expect(tool.inputSchema.properties).not.toHaveProperty("approve");
		}
	});
});

interface Seen {
	method: string;
	url: string;
	body: string;
	headers: IncomingMessage["headers"];
}

const approvalDetails = [
	{ field: "approval_id", value: "apr_7" },
	{
		field: "approval_url",
		value: "https://cloud.example.test/approvals/apr_7",
	},
	{ field: "poll_url", value: "/api/v1/approvals/apr_7/status" },
	{ field: "expires_at", value: "2999-01-01T00:00:00+00:00" },
];

describe("a tool call against the API", () => {
	let server: Server;
	let baseURL: string;
	let seen: Seen[];
	let statuses: string[];
	let refusal: { status: number; body: unknown } | undefined;
	let resendReply: { status: number; body?: unknown };

	beforeAll(async () => {
		server = createServer(async (request, response) => {
			let body = "";
			for await (const chunk of request) body += chunk.toString();
			seen.push({
				method: request.method ?? "",
				url: request.url ?? "",
				body,
				headers: request.headers,
			});
			const send = (status: number, payload?: unknown) => {
				response.statusCode = status;
				if (payload === undefined) return response.end();
				response.setHeader("Content-Type", "application/json");
				response.end(JSON.stringify(payload));
			};
			if (request.url?.endsWith("/approvals/apr_7/status")) {
				const status = statuses.length > 1 ? statuses.shift() : statuses[0];
				return send(200, {
					id: "apr_7",
					status,
					expires_at: "2999-01-01T00:00:00Z",
				});
			}
			if (request.headers["x-phala-approval"]) {
				return send(resendReply.status, resendReply.body);
			}
			if (refusal) return send(refusal.status, refusal.body);
			return send(200, {});
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("no address");
		baseURL = `http://127.0.0.1:${address.port}/api/v1`;
	});

	afterAll(() => {
		server.closeAllConnections();
		server.close();
	});

	beforeEach(() => {
		seen = [];
		statuses = ["approved"];
		refusal = {
			status: 428,
			body: {
				error_code: "ERR-06-019",
				message: "Approval required",
				details: approvalDetails,
			},
		};
		resendReply = {
			status: 202,
			body: { correlation_id: "corr_1", status: "in_progress" },
		};
	});

	/** The wait runs on a clock that only moves when the flow sleeps. */
	function host(waitSeconds = 5) {
		const client = createClient({
			apiKey: "phak_test",
			baseURL,
			version: "2026-11-11",
		}) as CliApiClient;
		let clock = Date.now();
		return createToolHost({
			client,
			credential: credential([], "legacy"),
			flow: new ApprovalFlow(client, {
				waitSeconds,
				now: () => clock,
				sleep: async (ms) => {
					clock += ms;
				},
			}),
			version: "test",
		});
	}

	function context(): McpCallContext & { notices: string[] } {
		const notices: string[] = [];
		return {
			signal: new AbortController().signal,
			notify: (m) => notices.push(m),
			notices,
		};
	}

	test("a refused request is approved, then sent again with the same body and the approval header", async () => {
		const args = { id: "cvm-one-test", vcpu: 2 };
		const ctx = context();

		const result = await host().callTool("update_cvm", args, ctx);

		expect(result.isError).toBeUndefined();
		expect(result.text).toContain("corr_1");
		const requests = seen.filter((entry) => !entry.url.includes("/approvals/"));
		expect(requests).toHaveLength(2);
		const [first, second] = requests as [Seen, Seen];
		expect(first.method).toBe("PATCH");
		expect(first.headers["x-phala-approval"]).toBeUndefined();
		expect(second.method).toBe(first.method);
		expect(second.url).toBe(first.url);
		expect(second.body).toBe(first.body);
		expect(JSON.parse(second.body)).toEqual({ vcpu: 2 });
		expect(second.headers["x-phala-approval"]).toBe("apr_7");
		expect(ctx.notices[0]).toContain(
			"https://cloud.example.test/approvals/apr_7",
		);
	});

	test("a denial runs nothing", async () => {
		statuses = ["pending", "denied"];

		const result = await host(60).callTool(
			"delete_cvm",
			{ id: "cvm-one-test" },
			context(),
		);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("denied");
		const sent = seen.filter((entry) => !entry.url.includes("/approvals/"));
		expect(sent).toHaveLength(1);
		expect(
			seen.filter((entry) => entry.url === "/api/v1/approvals/apr_7/status"),
		).toHaveLength(2);
	});

	test("a 409 on the approved request is reported and not sent again", async () => {
		resendReply = {
			status: 409,
			body: {
				error_code: "ERR-06-022",
				message: "This approval was already used by an earlier request",
				details: [{ field: "first_request_id", value: "req_3" }],
			},
		};

		const result = await host().callTool(
			"delete_cvm",
			{ id: "cvm-one-test" },
			context(),
		);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("req_3");
		expect(
			seen.filter((entry) => entry.headers["x-phala-approval"]),
		).toHaveLength(1);
	});

	test("the step-up 428 is an ordinary error, not an approval", async () => {
		refusal = {
			status: 428,
			body: {
				error_code: "ERR-06-018",
				message: "Two-factor step-up required",
				details: [],
			},
		};

		const result = await host().callTool(
			"stop_cvm",
			{ id: "cvm-one-test" },
			context(),
		);

		expect(result.isError).toBe(true);
		expect(result.text).toContain("Two-factor step-up required");
		expect(seen).toHaveLength(1);
		expect(seen.some((entry) => entry.url.includes("/approvals/"))).toBe(false);
	});

	test("check_approval resumes a wait that ended and then runs the request", async () => {
		statuses = ["pending", "pending", "pending", "approved"];
		const tool = host(4);

		const waiting = await tool.callTool(
			"delete_cvm",
			{ id: "cvm-one-test" },
			context(),
		);
		expect(waiting.isError).toBe(true);
		expect(waiting.text).toContain("apr_7");
		expect(waiting.text).toContain(
			"https://cloud.example.test/approvals/apr_7",
		);
		expect(
			seen.filter((entry) => entry.headers["x-phala-approval"]),
		).toHaveLength(0);

		const done = await tool.callTool(
			CHECK_APPROVAL_TOOL,
			{ approval_id: "apr_7" },
			context(),
		);

		expect(done.isError).toBeUndefined();
		expect(done.text).toContain("corr_1");
		const resent = seen.filter((entry) => entry.headers["x-phala-approval"]);
		expect(resent).toHaveLength(1);
		expect(resent[0]?.method).toBe("DELETE");
	});

	test("bad arguments are reported without calling the API", async () => {
		const result = await host().callTool("get_app", {}, context());

		expect(result.isError).toBe(true);
		expect(result.text).toContain("Invalid arguments");
		expect(seen).toHaveLength(0);
	});

	test("an unknown tool is reported", async () => {
		const result = await host().callTool("approve_request", {}, context());

		expect(result.isError).toBe(true);
		expect(result.text).toContain("Unknown tool");
	});
});
