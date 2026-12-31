import { afterEach, expect, test } from "bun:test";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import type { CommandContext } from "@/src/core/types";
import { runDeviceAuthFlow } from "./index";

const INTERVAL_MS = 20;
let server: Server | undefined;

afterEach(() => server?.close());

test("login polls again, less often, after a broken connection or a gateway error", async () => {
	const answers = ["break", 502, 503, 504, "pending", "token"];
	const polledAt: number[] = [];
	server = createServer((request, response) => {
		const json = (status: number, body: unknown) => {
			response.writeHead(status, { "Content-Type": "application/json" });
			response.end(JSON.stringify(body));
		};
		if (request.url?.endsWith("/auth/device/code")) {
			return json(200, {
				device_code: "device",
				user_code: "ABCD-EFGH",
				verification_uri: "https://cloud.example.com/cli/verify",
				verification_uri_complete:
					"https://cloud.example.com/cli/verify?code=ABCD-EFGH",
				expires_in: 60,
				interval: INTERVAL_MS / 1000,
			});
		}
		const answer = answers[polledAt.length];
		polledAt.push(Date.now());
		if (answer === "break") return request.socket.destroy();
		if (answer === "pending") {
			return json(400, { detail: { error: "authorization_pending" } });
		}
		if (answer === "token") {
			return json(200, { access_token: "phak_test", token_type: "bearer" });
		}
		return json(answer as number, { detail: "gateway error" });
	});
	await new Promise<void>((resolve) =>
		server?.listen(0, "127.0.0.1", () => resolve()),
	);
	const { port } = server.address() as AddressInfo;

	const token = await runDeviceAuthFlow(
		{
			stdout: new PassThrough(),
			stderr: new PassThrough(),
		} as unknown as CommandContext,
		{ noOpen: true, baseURL: `http://127.0.0.1:${port}` },
	);

	expect(token).toBe("phak_test");
	expect(polledAt).toHaveLength(answers.length);
	// The wait doubles with every failure in a row. Timers may fire 1 ms early.
	for (const failures of [1, 2, 3, 4]) {
		const waited = polledAt[failures] - polledAt[failures - 1];
		expect(waited).toBeGreaterThanOrEqual(INTERVAL_MS * 2 ** failures - 1);
	}
});
