import { afterAll, describe, expect, test } from "bun:test";
import { getGpuRentalStageStatus } from "@phala/cloud";
import type { CommandContext } from "@/src/core/types";
import { getClient } from "./client";

const API_KEY = "test-key";
let releaseRequests: (() => void) | undefined;
const requestsReleased = new Promise<void>((resolve) => {
	releaseRequests = resolve;
});
const requestStarts: number[] = [];

const server = Bun.serve({
	port: 0,
	async fetch() {
		requestStarts.push(Date.now());
		if (requestStarts.length === 3) {
			releaseRequests?.();
		}
		await requestsReleased;
		return Response.json({ ok: true });
	},
});

afterAll(() => {
	server.stop(true);
});

function context(
	env: Record<string, string | undefined>,
): Pick<CommandContext, "env" | "projectConfig" | "globalOptions"> {
	return {
		env: {
			PHALA_CLOUD_API_KEY: API_KEY,
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}`,
			...env,
		},
		projectConfig: {},
	};
}

describe("CLI API request pacing", () => {
	test("shares one request-start budget across clients for the same credential", async () => {
		const env = { PHALA_CLOUD_REQUESTS_PER_MINUTE: "600" };
		const first = await getClient(context(env));
		const second = await getClient(context(env));

		await Promise.all([
			first.get("/first"),
			second.get("/second"),
			first.get("/third"),
		]);

		expect(requestStarts).toHaveLength(3);
		expect(requestStarts[1] - requestStarts[0]).toBeGreaterThanOrEqual(70);
		expect(requestStarts[2] - requestStarts[1]).toBeGreaterThanOrEqual(70);
	}, 5000);

	test("bounds GPU rental polls without spending future request starts", async () => {
		const paths: string[] = [];
		const starts: number[] = [];
		const paymentServer = Bun.serve({
			port: 0,
			fetch(request) {
				paths.push(new URL(request.url).pathname);
				starts.push(Date.now());
				return Response.json({ status: "staged" });
			},
		});
		try {
			const client = await getClient(
				context({
					PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${paymentServer.port}`,
					PHALA_CLOUD_REQUESTS_PER_MINUTE: "60",
				}),
			);
			await client.get("/first");
			const poll = "/api/v1/gpu-rental/stages/private-stage-token/status";
			const signal = AbortSignal.timeout(20);
			const results = await Promise.race([
				Promise.all(
					Array.from({ length: 3 }, () =>
						getGpuRentalStageStatus(client, poll, { signal }).catch(
							(error: unknown) => error,
						),
					),
				),
				Bun.sleep(300).then(() => [
					"did not stop waiting for the request budget",
				]),
			]);
			for (const result of results) {
				expect(result).toBeInstanceOf(Error);
				expect(String(result)).not.toContain("private-stage-token");
			}
			expect(paths).toEqual(["/first"]);

			const followUpSignal = AbortSignal.timeout(3500);
			await Promise.all([
				client.get("/second", { signal: followUpSignal }),
				client.get("/third", { signal: followUpSignal }),
			]);
			expect(paths.slice(1).sort()).toEqual(["/second", "/third"]);
			expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(850);
			expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(850);
		} finally {
			paymentServer.stop(true);
		}
	});

	test.each(["", "0", "-1", "unlimited"])(
		"rejects invalid PHALA_CLOUD_REQUESTS_PER_MINUTE=%p",
		async (value) => {
			await expect(
				getClient(
					context({
						PHALA_CLOUD_API_KEY: `${API_KEY}-${JSON.stringify(value)}`,
						PHALA_CLOUD_REQUESTS_PER_MINUTE: value,
					}),
				),
			).rejects.toThrow(
				"PHALA_CLOUD_REQUESTS_PER_MINUTE must be a positive integer",
			);
		},
	);
});
