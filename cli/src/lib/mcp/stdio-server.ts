/**
 * A minimal Model Context Protocol server over stdio.
 *
 * Messages are JSON-RPC 2.0 objects, one per line. The server answers
 * `initialize`, `ping`, `tools/list` and `tools/call`, and ignores every other
 * notification. It needs no MCP library: the CLI only serves tools.
 */

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export interface McpToolDescriptor {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: Record<string, unknown>;
	readonly annotations?: {
		readonly readOnlyHint?: boolean;
		readonly destructiveHint?: boolean;
		readonly idempotentHint?: boolean;
		readonly openWorldHint?: boolean;
	};
}

export interface McpToolResult {
	readonly text: string;
	readonly isError?: boolean;
}

export interface McpCallContext {
	/** Aborted when the client cancels the call or closes the connection. */
	readonly signal: AbortSignal;
	/** Tell the person behind the agent something while the call is still running. */
	notify(message: string): void;
}

export interface McpToolHost {
	readonly serverInfo: { readonly name: string; readonly version: string };
	listTools(): readonly McpToolDescriptor[];
	callTool(
		name: string,
		args: Record<string, unknown>,
		context: McpCallContext,
	): Promise<McpToolResult>;
}

type RequestId = string | number;

interface JsonRpcMessage {
	readonly jsonrpc?: unknown;
	readonly id?: unknown;
	readonly method?: unknown;
	readonly params?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRequestId(value: unknown): value is RequestId {
	return typeof value === "string" || typeof value === "number";
}

export interface ServeOptions {
	readonly input: Readable;
	readonly output: Writable;
}

/** Serve until the input ends and every call in flight has finished. */
export async function serveMcpOverStdio(
	host: McpToolHost,
	options: ServeOptions,
): Promise<void> {
	const inFlight = new Map<RequestId, AbortController>();
	const running = new Set<Promise<void>>();

	const send = (message: Record<string, unknown>): void => {
		options.output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	};
	const reply = (id: RequestId | null, result: unknown): void =>
		send({ id, result });
	const fail = (id: RequestId | null, code: number, message: string): void =>
		send({ id, error: { code, message } });
	const notify = (method: string, params: Record<string, unknown>): void =>
		send({ method, params });

	const handleToolCall = async (
		id: RequestId,
		params: unknown,
	): Promise<void> => {
		if (!isRecord(params) || typeof params.name !== "string") {
			fail(id, INVALID_PARAMS, "tools/call needs a tool name");
			return;
		}
		const args = params.arguments ?? {};
		if (!isRecord(args)) {
			fail(id, INVALID_PARAMS, "Tool arguments must be an object");
			return;
		}
		const progressToken = isRecord(params._meta)
			? params._meta.progressToken
			: undefined;
		const controller = new AbortController();
		inFlight.set(id, controller);
		let notices = 0;
		try {
			const result = await host.callTool(params.name, args, {
				signal: controller.signal,
				notify(message) {
					notify("notifications/message", {
						level: "info",
						logger: "phala",
						data: message,
					});
					if (
						typeof progressToken === "string" ||
						typeof progressToken === "number"
					) {
						notices += 1;
						notify("notifications/progress", {
							progressToken,
							progress: notices,
							message,
						});
					}
				},
			});
			if (controller.signal.aborted) return;
			reply(id, {
				content: [{ type: "text", text: result.text }],
				isError: result.isError === true,
			});
		} catch (error) {
			if (controller.signal.aborted) return;
			fail(
				id,
				INTERNAL_ERROR,
				error instanceof Error ? error.message : String(error),
			);
		} finally {
			inFlight.delete(id);
		}
	};

	const handle = async (message: JsonRpcMessage): Promise<void> => {
		const { method, id, params } = message;
		if (message.jsonrpc !== "2.0" || typeof method !== "string") {
			if (isRequestId(id))
				fail(id, INVALID_REQUEST, "Not a JSON-RPC 2.0 request");
			return;
		}
		if (!isRequestId(id)) {
			// A notification: nothing is sent back.
			if (method === "notifications/cancelled" && isRecord(params)) {
				const target = params.requestId;
				if (isRequestId(target)) inFlight.get(target)?.abort();
			}
			return;
		}
		switch (method) {
			case "initialize": {
				const asked = isRecord(params) ? params.protocolVersion : undefined;
				reply(id, {
					protocolVersion:
						typeof asked === "string" &&
						SUPPORTED_PROTOCOL_VERSIONS.includes(asked)
							? asked
							: SUPPORTED_PROTOCOL_VERSIONS[0],
					capabilities: { tools: { listChanged: false }, logging: {} },
					serverInfo: host.serverInfo,
				});
				return;
			}
			case "ping":
				reply(id, {});
				return;
			case "tools/list":
				reply(id, { tools: host.listTools() });
				return;
			case "tools/call":
				await handleToolCall(id, params);
				return;
			default:
				fail(id, METHOD_NOT_FOUND, `Method not found: ${method}`);
		}
	};

	const lines = createInterface({
		input: options.input,
		crlfDelay: Number.POSITIVE_INFINITY,
	});
	for await (const line of lines) {
		if (line.trim().length === 0) continue;
		let message: unknown;
		try {
			message = JSON.parse(line);
		} catch {
			fail(null, PARSE_ERROR, "Parse error");
			continue;
		}
		if (!isRecord(message)) {
			fail(null, INVALID_REQUEST, "Not a JSON-RPC 2.0 request");
			continue;
		}
		// Calls run side by side so a long approval wait never blocks `ping`.
		const task = handle(message).finally(() => running.delete(task));
		running.add(task);
	}
	for (const controller of inFlight.values()) controller.abort();
	await Promise.allSettled([...running]);
}
