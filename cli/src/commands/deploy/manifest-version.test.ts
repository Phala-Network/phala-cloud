/**
 * The integer `manifest_version` warning. Phala Cloud writes `manifest_version`
 * from the OS image (2 below dstack 0.6.0, "3" from 0.6.0), so the release the
 * deployment lands on decides whether the warning applies.
 */

import { describe, expect, test } from "bun:test";
import type { OsImageCatalogEntry } from "./dev-box";
import { resolveManifestVersionWarning } from "./manifest-version";

function image(slug: string, version: string): OsImageCatalogEntry {
	return {
		name: slug,
		slug,
		version,
		is_dev: false,
		requires_gpu: false,
		os_image_hash: null,
	};
}

const catalog = [
	image("dstack-0.5.7", "0.5.7"),
	image("dstack-0.6.0", "0.6.0"),
	image("dstack-0.6.3", "0.6.3"),
];

function failingCatalog(): Promise<OsImageCatalogEntry[]> {
	throw new Error("the catalog must not be read");
}

describe("resolveManifestVersionWarning", () => {
	test("warns for a pinned image below dstack 0.6.0", async () => {
		const warning = await resolveManifestVersionWarning({
			image: "dstack-0.5.7",
			loadCatalog: async () => catalog,
		});
		expect(warning).toContain("dstack OS 0.5.7");
		expect(warning).toContain('manifest_version "3"');
	});

	test("stays quiet for a pinned image from dstack 0.6.0", async () => {
		for (const slug of ["dstack-0.6.0", "dstack-0.6.3"]) {
			expect(
				await resolveManifestVersionWarning({
					image: slug,
					loadCatalog: async () => catalog,
				}),
			).toBeUndefined();
		}
	});

	test("stays quiet for an image the catalog does not know", async () => {
		expect(
			await resolveManifestVersionWarning({
				image: "unknown",
				loadCatalog: async () => catalog,
			}),
		).toBeUndefined();
	});

	test("a create without --image leaves the choice to the backend", async () => {
		expect(
			await resolveManifestVersionWarning({ loadCatalog: failingCatalog }),
		).toBeUndefined();
	});

	test("an update without --image reads the CVM's OS release", async () => {
		expect(
			await resolveManifestVersionWarning({
				cvm: { os: { version: "0.5.4.1" } },
				loadCatalog: failingCatalog,
			}),
		).toContain("dstack OS 0.5.4.1");
		expect(
			await resolveManifestVersionWarning({
				cvm: {
					os: { version: "0.6.1" },
					compose_file: { manifest_version: 2 },
				},
				loadCatalog: failingCatalog,
			}),
		).toBeUndefined();
	});

	test("an update falls back to the deployed manifest_version type", async () => {
		const warning = await resolveManifestVersionWarning({
			cvm: { compose_file: { manifest_version: 2 } },
			loadCatalog: failingCatalog,
		});
		// The OS release is unknown here, so the message states the deployed
		// compose's integer form instead of asserting a release below 0.6.0.
		expect(warning).toContain(
			"deployed app compose carries the integer manifest_version 2",
		);
		expect(warning).not.toContain("dstack OS below 0.6.0");
		expect(
			await resolveManifestVersionWarning({
				cvm: { compose_file: { manifest_version: "3" } },
				loadCatalog: failingCatalog,
			}),
		).toBeUndefined();
	});

	test("an update that pins --image follows the new image", async () => {
		expect(
			await resolveManifestVersionWarning({
				image: "dstack-0.6.0",
				cvm: { os: { version: "0.5.7" } },
				loadCatalog: async () => catalog,
			}),
		).toBeUndefined();
	});
});
