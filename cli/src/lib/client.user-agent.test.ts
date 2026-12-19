import { describe, expect, test } from "bun:test";
import { CLI_USER_AGENT } from "@/src/utils/cli-version";
import { getClient, getClientWithKey } from "./client";

describe("CLI client User-Agent", () => {
	test("getClient sets phala-cli User-Agent", async () => {
		const client = await getClient({
			env: {},
			projectConfig: {},
			globalOptions: { apiToken: "phak_test", json: false, interactive: false },
		});
		const userAgent = new Headers(client.config.headers).get("User-Agent");
		expect(userAgent).toBe(CLI_USER_AGENT);
		expect(userAgent).not.toMatch(/^phala-cloud-sdk-js\//);
	});

	test("getClientWithKey sets phala-cli User-Agent", async () => {
		const client = await getClientWithKey("phak_other");
		const userAgent = new Headers(client.config.headers).get("User-Agent");
		expect(userAgent).toBe(CLI_USER_AGENT);
		expect(userAgent).not.toMatch(/^phala-cloud-sdk-js\//);
	});
});
