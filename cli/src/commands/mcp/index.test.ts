import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

const CLI_ROOT = join(import.meta.dir, "..", "..", "..");

const credential = {
	kind: "api_key",
	workspace_id: "ws_1",
	principal: { type: "member", id: "usr_1", name: "agent-owner" },
	credential_id: "tok_1",
	name: "agent",
	scope_mode: "scoped",
	scopes: [
		{ scope: "cvms:read", mode: "allow" },
		{ scope: "cvm_power:write", mode: "approve" },
	],
	admin: false,
};

const openapi = {
	paths: {
		"/api/v1/cvms/paginated": { get: { "x-token-scopes": ["cvms:read"] } },
		"/api/v1/cvms/{cvm_id}": {
			get: { "x-token-scopes": ["cvms:read"] },
			patch: { "x-token-scopes": ["cvms:write"] },
			delete: { "x-token-scopes": ["cvms_delete:write"] },
		},
		"/api/v1/cvms/{cvm_id}/stop": {
			post: { "x-token-scopes": ["cvm_power:write"] },
		},
	},
};

const approvalBody = {
	error_code: "ERR-06-019",
	message: "Approval required",
	details: [
		{ field: "approval_id", value: "apr_e2e" },
		{
			field: "approval_url",
			value: "https://cloud.example.test/approvals/apr_e2e",
		},
		{ field: "poll_url", value: "/api/v1/approvals/apr_e2e/status" },
		{ field: "expires_at", value: "2999-01-01T00:00:00+00:00" },
	],
};

let server: Server;
let origin: string;
const stopRequests: Array<{ approval: string | undefined }> = [];

beforeAll(async () => {
	server = createServer((request, response) => {
		const send = (status: number, body: unknown) => {
			response.statusCode = status;
			response.setHeader("Content-Type", "application/json");
			response.end(JSON.stringify(body));
		};
		request.resume();
		if (request.url === "/openapi.json") return send(200, openapi);
		if (request.url === "/api/v1/auth/credential") return send(200, credential);
		if (request.url === "/api/v1/approvals/apr_e2e/status") {
			return send(200, {
				id: "apr_e2e",
				status: "approved",
				expires_at: "2999-01-01T00:00:00Z",
			});
		}
		if (request.method === "POST" && request.url === "/api/v1/cvms/c1/stop") {
			const approval = request.headers["x-phala-approval"] as
				| string
				| undefined;
			stopRequests.push({ approval });
			return approval ? send(200, { stopped: "c1" }) : send(428, approvalBody);
		}
		return send(404, { detail: "not found" });
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("no address");
	origin = `http://127.0.0.1:${address.port}`;
});

afterAll(() => {
	server.closeAllConnections();
	server.close();
});

describe("phala mcp", () => {
	test("serves the tools of the credential and runs an approved call end to end", async () => {
		const child = spawn(
			process.execPath,
			[
				"src/index.ts",
				"mcp",
				"--approval-wait",
				"30",
				"--openapi-url",
				`${origin}/openapi.json`,
			],
			{
				cwd: CLI_ROOT,
				env: {
					PATH: process.env.PATH ?? "",
					HOME: process.env.HOME ?? "",
					PHALA_CLOUD_DIR: mkdtempSync(join(tmpdir(), "phala-mcp-test-")),
					PHALA_CLOUD_API_KEY: "phak_e2e",
					PHALA_CLOUD_API_PREFIX: `${origin}/api/v1`,
					PHALA_DISABLE_UPDATE_CHECK: "1",
				},
				stdio: ["pipe", "pipe", "pipe"],
			},
		);
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => {
			stdout += chunk.toString();
		});
		child.stderr.on("data", (chunk) => {
			stderr += chunk.toString();
		});
		const exited = new Promise<number | null>((resolve) =>
			child.on("close", resolve),
		);
		const watchdog = setTimeout(() => child.kill(), 20_000);

		const replies = async (id: number) => {
			for (let i = 0; i < 400; i += 1) {
				for (const line of stdout.split("\n")) {
					if (!line.trim()) continue;
					const message = JSON.parse(line);
					if (message.id === id) return message;
				}
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
			throw new Error(`no reply to ${id}; stderr: ${stderr}`);
		};
		const send = (message: unknown) =>
			child.stdin.write(`${JSON.stringify(message)}\n`);

		try {
			send({
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: { protocolVersion: "2025-06-18" },
			});
			expect((await replies(1)).result.serverInfo.name).toBe("phala");

			send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
			const tools: Array<{ name: string; description: string }> = (
				await replies(2)
			).result.tools;
			const names = tools.map((tool) => tool.name);
			expect(names).toContain("get_cvm");
			expect(names).toContain("stop_cvm");
			expect(names).toContain("check_approval");
			expect(names).not.toContain("delete_cvm");
			expect(names).not.toContain("update_cvm");
			expect(
				tools.find((tool) => tool.name === "stop_cvm")?.description,
			).toContain("Needs human approval in the Phala Cloud console");

			send({
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "stop_cvm", arguments: { id: "c1" } },
			});
			const call = (await replies(3)).result;
			expect(call.isError).toBe(false);
			expect(call.content[0].text).toContain('"stopped": "c1"');
			expect(stopRequests.map((entry) => entry.approval)).toEqual([
				undefined,
				"apr_e2e",
			]);
			expect(stdout).toContain("cloud.example.test/approvals/apr_e2e");
		} finally {
			child.stdin.end();
			clearTimeout(watchdog);
		}
		expect(await exited).toBe(0);
		expect(stderr).toContain("serving");
		for (const line of stdout.split("\n").filter((entry) => entry.trim())) {
			expect(() => JSON.parse(line)).not.toThrow();
		}
	}, 30_000);
});
