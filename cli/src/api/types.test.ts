import { describe, expect, expectTypeOf, test } from "bun:test";

import {
	type ComposeFile,
	type ReplicateCvmResponse,
	composeFileSchema,
	replicateCvmResponseSchema,
} from "./types";

// dstack serialises manifest_version as a JSON number (2) for legacy
// composes and as a JSON string ("3") from manifest v3 on.
describe("manifest_version accepts int or string", () => {
	const composeFile = {
		docker_compose_file: "services: {}",
		features: [],
		kms_enabled: false,
		name: "app",
		public_logs: true,
		public_sysinfo: true,
		tproxy_enabled: false,
	};

	const replica = {
		id: "vm-1",
		name: "vm",
		status: "running",
		teepod_id: 1,
		teepod: { id: 1, name: "node" },
		app_id: "app-1",
		vcpu: 2,
		memory: 4096,
		disk_size: 40,
		created_at: "2026-01-01T00:00:00Z",
	};

	test("preserves both manifest versions in the public types", () => {
		expectTypeOf<ComposeFile["manifest_version"]>().toEqualTypeOf<
			number | string
		>();
		expectTypeOf<ReplicateCvmResponse["manifest_version"]>().toEqualTypeOf<
			number | string | null | undefined
		>();
	});

	test("composeFileSchema", () => {
		expect(
			composeFileSchema.parse({ ...composeFile, manifest_version: 2 })
				.manifest_version,
		).toBe(2);
		expect(
			composeFileSchema.parse({ ...composeFile, manifest_version: "3" })
				.manifest_version,
		).toBe("3");
	});

	test("replicateCvmResponseSchema", () => {
		expect(
			replicateCvmResponseSchema.parse({ ...replica, manifest_version: 2 })
				.manifest_version,
		).toBe(2);
		expect(
			replicateCvmResponseSchema.parse({ ...replica, manifest_version: "3" })
				.manifest_version,
		).toBe("3");
		expect(
			replicateCvmResponseSchema.parse({ ...replica, manifest_version: null })
				.manifest_version,
		).toBeNull();
	});
});
