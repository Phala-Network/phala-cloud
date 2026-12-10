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

	test("GPU rental polls do not use the workspace request budget", async () => {
		const poll = "/api/v1/gpu-rental/stages/private-stage-token/status";
		const controller = new AbortController();
		let abortNextPoll = false;
		const requests: {
			path: string;
			apiKey: string | null;
			startedAt: number;
		}[] = [];
		const paymentServer = Bun.serve({
			port: 0,
			fetch(request) {
				const path = new URL(request.url).pathname;
				requests.push({
					path,
					apiKey: request.headers.get("X-API-Key"),
					startedAt: Date.now(),
				});
				if (abortNextPoll && path === poll) controller.abort();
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
			await expect(
				getGpuRentalStageStatus(client, poll, {
					signal: AbortSignal.timeout(500),
				}),
			).resolves.toEqual({ status: "staged" });

			abortNextPoll = true;
			await expect(
				getGpuRentalStageStatus(client, poll, { signal: controller.signal }),
			).rejects.toMatchObject({ status: 0 });

			const followUpSignal = AbortSignal.timeout(3500);
			await Promise.all([
				client.get("/second", { signal: followUpSignal }),
				client.get("/third", { signal: followUpSignal }),
			]);
			const [first, guest, abortedGuest, ...followUps] = requests;
			expect(first).toMatchObject({ path: "/first", apiKey: API_KEY });
			expect(guest).toMatchObject({ path: poll, apiKey: null });
			expect(abortedGuest).toMatchObject({ path: poll, apiKey: null });
			expect(
				followUps.map(({ path, apiKey }) => [path, apiKey]).sort(),
			).toEqual([
				["/second", API_KEY],
				["/third", API_KEY],
			]);
			expect(followUps[0].startedAt - first.startedAt).toBeGreaterThanOrEqual(
				850,
			);
			expect(
				followUps[1].startedAt - followUps[0].startedAt,
			).toBeGreaterThanOrEqual(850);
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
