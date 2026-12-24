import { describe, expect, mock, test } from "bun:test";
import { type Client, DEFAULT_API_VERSION } from "@phala/cloud";
import { appsCommandSchema } from "@/src/commands/apps/command";
import { cvmsListCommandSchema } from "@/src/commands/cvms/list/command";
import { listAppsWithCvmStatus } from "./list-apps-with-cvm-status";

describe("KMS slug filtering for apps and cvms list", () => {
	test("schemas accept kmsSlug and deprecated kmsType", () => {
		expect(appsCommandSchema.parse({ kmsSlug: "fast-eth" }).kmsSlug).toBe(
			"fast-eth",
		);
		expect(cvmsListCommandSchema.parse({ kmsSlug: "fast-eth" }).kmsSlug).toBe(
			"fast-eth",
		);
		expect(appsCommandSchema.parse({ kmsType: "ethereum" }).kmsType).toBe(
			"ethereum",
		);
	});

	test("listAppsWithCvmStatus forwards kms_slug to GET /apps", async () => {
		const get = mock(async () => ({
			dstack_apps: [],
			page: 1,
			page_size: 50,
			total: 0,
			total_pages: 0,
		}));
		const client = {
			config: { version: DEFAULT_API_VERSION },
			get,
		} as unknown as Client;

		const result = await listAppsWithCvmStatus(client, {
			page: 1,
			pageSize: 50,
			kmsSlug: "fast-eth",
		});

		expect(result.success).toBe(true);
		expect(get).toHaveBeenCalledWith("/apps", {
			params: expect.objectContaining({
				kms_slug: "fast-eth",
			}),
		});
	});
});
