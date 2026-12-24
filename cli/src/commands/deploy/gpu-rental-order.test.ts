import { describe, expect, test } from "bun:test";
import type { ProfileSource, ResolvedAuth } from "@/src/utils/credentials";
import { gpuRentalOrdersCommand } from "./gpu-rental-order";

function auth(profileName: string, profileSource: ProfileSource): ResolvedAuth {
	return {
		apiKey: "key",
		bearerToken: null,
		workspace: null,
		baseURL: "https://cloud-api.phala.com/api/v1",
		profileName,
		profileSource,
		tokenSource: "file",
		apiPrefixSource: "default",
	};
}

describe("gpuRentalOrdersCommand", () => {
	test.each(["current", "default"] as const)(
		"leaves the %s profile implicit",
		(source) => {
			expect(
				gpuRentalOrdersCommand(auth("team", source), "/gpu-rental/orders"),
			).toBe("phala api /gpu-rental/orders");
		},
	);

	test.each(["flag", "env", "project"] as const)(
		"names a profile chosen by %s",
		(source) => {
			expect(
				gpuRentalOrdersCommand(auth("team", source), "/gpu-rental/orders"),
			).toBe("phala api /gpu-rental/orders --profile team");
		},
	);

	test("quotes a profile name the shell would split", () => {
		expect(
			gpuRentalOrdersCommand(auth("my team's", "flag"), "/gpu-rental/orders"),
		).toBe(`phala api /gpu-rental/orders --profile 'my team'\\''s'`);
	});
});
