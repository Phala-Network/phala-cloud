import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { type McpToolHost, serveMcpOverStdio } from "./stdio-server";

function setup(host: McpToolHost) {
	const input = new PassThrough();
	const output = new PassThrough();
	const lines: Array<Record<string, unknown>> = [];
	let buffer = "";
	output.on("data", (chunk: Buffer) => {
		buffer += chunk.toString();
		let newline = buffer.indexOf("\n");
		while (newline >= 0) {
			lines.push(JSON.parse(buffer.slice(0, newline)));
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");
		}
	});
	const done = serveMcpOverStdio(host, { input, output });
	const send = (message: unknown) =>
		input.write(`${JSON.stringify(message)}\n`);
	const reply = async (id: number) => {
		for (let i = 0; i < 200; i += 1) {
			const found = lines.find((line) => line.id === id);
			if (found) return found;
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		throw new Error(`no reply to ${id}`);
	};
	return { input, send, reply, lines, done };
}

const host: McpToolHost = {
	serverInfo: { name: "phala", version: "1.0.0" },
	listTools: () => [
		{
			name: "echo",
			description: "Echo",
			inputSchema: { type: "object", properties: {} },
		},
	],
	async callTool(name, args, context) {
		if (name === "slow") {
			await new Promise<void>((resolve) => {
				context.signal.addEventListener("abort", () => resolve());
				setTimeout(resolve, 2_000);
			});
			return { text: "late" };
		}
		if (name === "notify") {
			context.notify("hello");
			return { text: "sent" };
		}
		if (name === "boom") throw new Error("exploded");
		return { text: JSON.stringify(args) };
	},
};

describe("serveMcpOverStdio", () => {
	test("answers initialize with the requested protocol version and the tools capability", async () => {
		const { send, reply, input, done } = setup(host);
		send({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: { protocolVersion: "2025-03-26" },
		});
		send({ jsonrpc: "2.0", method: "notifications/initialized" });

		const result = (await reply(1)).result as Record<string, unknown>;

		expect(result.protocolVersion).toBe("2025-03-26");
		expect(result.capabilities).toHaveProperty("tools");
		expect(result.serverInfo).toEqual({ name: "phala", version: "1.0.0" });
		input.end();
		await done;
	});

	test("lists tools, calls them and sends nothing for notifications", async () => {
		const { send, reply, lines, input, done } = setup(host);
		send({ jsonrpc: "2.0", method: "notifications/initialized" });
		send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
		send({
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: { name: "echo", arguments: { a: 1 } },
		});

		expect(
			((await reply(2)).result as { tools: unknown[] }).tools,
		).toHaveLength(1);
		expect((await reply(3)).result).toEqual({
			content: [{ type: "text", text: '{"a":1}' }],
			isError: false,
		});
		expect(
			lines.filter((line) => line.id === undefined || line.id === null),
		).toHaveLength(0);
		input.end();
		await done;
	});

	test("reports a failing tool as an error reply and a missing method as not found", async () => {
		const { send, reply, input, done } = setup(host);
		send({
			jsonrpc: "2.0",
			id: 4,
			method: "tools/call",
			params: { name: "boom" },
		});
		send({ jsonrpc: "2.0", id: 5, method: "resources/list" });

		expect(((await reply(4)).error as { message: string }).message).toBe(
			"exploded",
		);
		expect((await reply(5)).error).toMatchObject({ code: -32601 });
		input.end();
		await done;
	});

	test("answers a line that is not JSON with a parse error", async () => {
		const { input, lines, done } = setup(host);
		input.write("not json\n");
		input.end();
		await done;

		expect(lines[0]?.error).toMatchObject({ code: -32700 });
	});

	test("answers ping while a call is still running", async () => {
		const { send, reply, lines, input, done } = setup(host);
		send({
			jsonrpc: "2.0",
			id: 6,
			method: "tools/call",
			params: { name: "slow" },
		});
		send({ jsonrpc: "2.0", id: 7, method: "ping" });

		expect((await reply(7)).result).toEqual({});
		expect(lines.find((line) => line.id === 6)).toBeUndefined();
		input.end();
		await done;
	});

	test("a cancelled call gets no reply", async () => {
		const { send, reply, lines, input, done } = setup(host);
		send({
			jsonrpc: "2.0",
			id: 8,
			method: "tools/call",
			params: { name: "slow" },
		});
		send({
			jsonrpc: "2.0",
			method: "notifications/cancelled",
			params: { requestId: 8 },
		});
		send({ jsonrpc: "2.0", id: 9, method: "ping" });

		await reply(9);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(lines.find((line) => line.id === 8)).toBeUndefined();
		input.end();
		await done;
	});

	test("sends progress notices while a call runs", async () => {
		const { send, reply, lines, input, done } = setup(host);
		send({
			jsonrpc: "2.0",
			id: 10,
			method: "tools/call",
			params: { name: "notify", _meta: { progressToken: "p1" } },
		});

		await reply(10);
		const methods = lines.map((line) => line.method).filter(Boolean);
		expect(methods).toContain("notifications/message");
		expect(methods).toContain("notifications/progress");
		input.end();
		await done;
	});
});
