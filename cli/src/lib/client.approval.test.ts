import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	spyOn,
	test,
} from "bun:test";
import { ApprovalRequiredError } from "@phala/cloud";
import { runApiCommand } from "@/src/commands/api/index";
import type { ApiCommandInput } from "@/src/commands/api/command";
import type { CommandContext } from "@/src/core/types";
import {
	APPROVAL_NOT_SUPPORTED_MESSAGE,
	buildJsonCliError,
	normalizeCliError,
	renderHumanCliError,
} from "@/src/utils/logger";
import { getClient } from "./client";

const APPROVAL_URL = "https://cloud.example.com/approvals/apr_1";

const server = Bun.serve({
	port: 0,
	fetch() {
		return Response.json(
			{
				error_code: "ERR-06-019",
				message: "This operation needs a human's approval before it can run",
				details: [
					{ field: "approval_id", value: "apr_1" },
					{ field: "approval_url", value: APPROVAL_URL },
					{ field: "poll_url", value: "/api/v1/approvals/apr_1/status" },
				],
			},
			{ status: 428 },
		);
	},
});

afterAll(() => {
	server.stop(true);
});

let stderr = "";
let stderrSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
	stderr = "";
	stderrSpy = spyOn(process.stderr, "write").mockImplementation(((
		chunk: string | Uint8Array,
	) => {
		stderr += String(chunk);
		return true;
	}) as typeof process.stderr.write);
});

afterEach(() => {
	stderrSpy.mockRestore();
});

const env = {
	PHALA_CLOUD_API_KEY: "test-key",
	PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
};

describe("an API key that requires approval", () => {
	test("requests fail with ApprovalRequiredError", async () => {
		const client = await getClient({ env, projectConfig: {} });

		const error = await client.post("/cvms/app_1/restart", {}).catch((e) => e);

		expect(error).toBeInstanceOf(ApprovalRequiredError);
	});

	test("the error shows the message and no approval link, as text and JSON", async () => {
		const client = await getClient({ env, projectConfig: {} });
		const error = await client.post("/cvms/app_1/restart", {}).catch((e) => e);

		const envelope = normalizeCliError(error);
		const human = renderHumanCliError(envelope);
		const json = JSON.stringify(buildJsonCliError(envelope));

		expect(human).toContain(APPROVAL_NOT_SUPPORTED_MESSAGE);
		expect(human).toContain("ERR-06-019");
		expect(json).toContain(APPROVAL_NOT_SUPPORTED_MESSAGE);
		for (const output of [human, json]) {
			expect(output).not.toContain(APPROVAL_URL);
			expect(output).not.toContain("approval_url");
		}
	});

	test("phala api prints the message and exits non-zero without the link", async () => {
		const { exitCode, stdout } = await runApi();

		expect(exitCode).toBe(1);
		expect(stdout).toBe("");
		expect(stderr).toContain(APPROVAL_NOT_SUPPORTED_MESSAGE);
		expect(stderr).not.toContain(APPROVAL_URL);
	});
});

async function runApi(
	overrides: Partial<ApiCommandInput> = {},
): Promise<{ exitCode: number | undefined; stdout: string }> {
	let stdout = "";
	const context = {
		argv: [],
		rawFlags: {},
		rawPositionals: ["/cvms/app_1/restart"],
		cwd: process.cwd(),
		env,
		stdout: {
			write: (chunk: string | Uint8Array) => {
				stdout += String(chunk);
				return true;
			},
		} as unknown as NodeJS.WriteStream,
		stderr: process.stderr,
		stdin: {} as unknown as NodeJS.ReadStream,
		projectConfig: {},
		success: () => {},
		fail: () => {},
	} as unknown as CommandContext;
	const input: ApiCommandInput = {
		endpoint: "/cvms/app_1/restart",
		method: "POST",
		multipart: false,
		include: false,
		silent: false,
		...overrides,
	};
	const exitCode = await runApiCommand(input, context);
	return { exitCode, stdout };
}
