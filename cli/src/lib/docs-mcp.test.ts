import { describe, expect, spyOn, test } from "bun:test";
import { docsGrepCommand } from "@/src/commands/docs/grep";
import type { CommandContext } from "@/src/core/types";
import {
	callDocsTool,
	normalizeDocPath,
	parseDocsFsOutput,
	shellQuote,
} from "./docs-mcp";

describe("parseDocsFsOutput", () => {
	test("parses stdout-only output", () => {
		const result = parseDocsFsOutput("exit: 0\n--- stdout ---\nhello\nworld\n");
		expect(result.exit).toBe(0);
		expect(result.stdout).toBe("hello\nworld\n");
		expect(result.stderr).toBe("");
	});

	test("parses stderr-only output", () => {
		const result = parseDocsFsOutput(
			"exit: 1\n--- stderr ---\ncat: /x: No such file or directory\n",
		);
		expect(result.exit).toBe(1);
		expect(result.stdout).toBe("");
		expect(result.stderr).toBe("cat: /x: No such file or directory\n");
	});

	test("parses combined stdout and stderr", () => {
		const result = parseDocsFsOutput(
			"exit: 2\n--- stdout ---\npartial\n--- stderr ---\noops\n",
		);
		expect(result.exit).toBe(2);
		expect(result.stdout).toBe("partial");
		expect(result.stderr).toBe("oops\n");
	});

	test("passes through unmarked output", () => {
		const result = parseDocsFsOutput("just text");
		expect(result.exit).toBe(0);
		expect(result.stdout).toBe("just text");
	});
});

describe("shellQuote", () => {
	test("wraps in single quotes", () => {
		expect(shellQuote("hello world")).toBe("'hello world'");
	});

	test("escapes embedded single quotes", () => {
		expect(shellQuote("it's")).toBe(`'it'\\''s'`);
	});
});

describe("normalizeDocPath", () => {
	test("strips docs.phala.com URLs", () => {
		expect(
			normalizeDocPath("https://docs.phala.com/phala-cloud/getting-started"),
		).toBe("/phala-cloud/getting-started");
	});

	test("adds a leading slash", () => {
		expect(normalizeDocPath("dstack/overview")).toBe("/dstack/overview");
	});

	test("drops anchors and query strings", () => {
		expect(normalizeDocPath("/quickstart#step-2?x=1")).toBe("/quickstart");
	});
});

describe("callDocsTool timeout handling", () => {
	test("maps fetch TimeoutError to a deadline message using timeoutMs", async () => {
		const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(
			new DOMException("The operation timed out.", "TimeoutError"),
		);
		const options = {
			url: "https://docs.example.test/mcp",
			timeoutMs: 2000,
		};
		try {
			await expect(
				callDocsTool("docs_grep", { pattern: "x" }, options),
			).rejects.toThrow("did not respond within 2s");
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			const init = fetchSpy.mock.calls[0]?.[1];
			expect(init?.signal).toBeInstanceOf(AbortSignal);
		} finally {
			fetchSpy.mockRestore();
		}
	});
});

describe("docsGrepCommand ripgrep flags", () => {
	test("passes flag-like pattern after -e separator", async () => {
		const responseBody = JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			result: { content: [{ type: "text", text: "match output\n" }] },
		});
		const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(responseBody, {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
		const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(() => true);
		const context: CommandContext = {
			argv: [],
			rawFlags: {},
			rawPositionals: [],
			cwd: "",
			env: { PHALA_DOCS_MCP_URL: "https://docs.example.test/mcp" },
			stdout: process.stdout,
			stderr: process.stderr,
			stdin: process.stdin,
			projectConfig: {},
			success: () => undefined,
			fail: (message) => {
				throw new Error(message);
			},
			failWithError: (error) => {
				throw error;
			},
		};
		try {
			const exitCode = await docsGrepCommand.run(
				{ pattern: "--include", files: false, json: false },
				context,
			);
			const payload: unknown = JSON.parse(
				String(fetchSpy.mock.calls[0]?.[1]?.body),
			);
			expect(exitCode).toBe(0);
			expect(payload).toMatchObject({
				params: { arguments: { command: "rg -Sn -e '--include' '/'" } },
			});
			expect(stdoutSpy).toHaveBeenCalledWith("match output\n");
		} finally {
			stdoutSpy.mockRestore();
			fetchSpy.mockRestore();
		}
	});
});
