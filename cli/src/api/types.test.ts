import { describe, expect, expectTypeOf, test } from "bun:test";
import type { Client, CvmCreateResourceGraph } from "@phala/cloud";
import {
	detail,
	replica,
	snp_attestation,
} from "../../../test-vectors/cvm_responses.json";

import {
	type ComposeFile,
	type CvmCreateResourcesResponse,
	composeFileSchema,
	cvmAttestationResponseSchema,
	type ReplicateCvmResponse,
	replicateCvmResponseSchema,
	teepodSchema,
} from "./types";

test("the CLI accepts the SDK resource graph and replica output types", () => {
	expectTypeOf<CvmCreateResourceGraph>().toExtend<CvmCreateResourcesResponse>();
	expectTypeOf<
		Awaited<ReturnType<Client["replicateCvm"]>>
	>().toExtend<ReplicateCvmResponse>();
});

test("node region can be absent or explicitly null", () => {
	const node = { teepod_id: 42, name: "worker", node: "node-42" };
	expect(teepodSchema.parse({ ...node, region_identifier: null })).toEqual({
		...node,
		region_identifier: null,
	});
	expect(teepodSchema.parse(node)).toEqual(node);
});

test("replica responses preserve both null and omitted teepods", () => {
	const { teepod, ...withoutPlacement } = replica;
	expect(teepod).toBeDefined();
	expect(replicateCvmResponseSchema.parse(withoutPlacement)).toEqual(
		withoutPlacement,
	);
	const pendingPlacement = { ...replica, teepod: null };
	expect(replicateCvmResponseSchema.parse(pendingPlacement)).toEqual(
		pendingPlacement,
	);
});

test("SEV-SNP reports preserve the compose without TDX measurements", () => {
	const report = cvmAttestationResponseSchema.parse(snp_attestation);
	expect(report.tcb_info).toEqual(snp_attestation.tcb_info);
	expect(report.compose_file).toBe(snp_attestation.compose_file);
});

// dstack serialises manifest_version as a JSON number (2) for legacy
// composes and as a JSON string ("3") from manifest v3 on.
describe("manifest_version accepts int or string", () => {
	const composeFile = detail.compose_file;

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
		expect(composeFileSchema.parse(composeFile)).toEqual(composeFile);
	});

	test("replicateCvmResponseSchema", () => {
		expect(
			replicateCvmResponseSchema.parse({ ...replica, manifest_version: 2 })
				.manifest_version,
		).toBe(2);
		expect(replicateCvmResponseSchema.parse(replica)).toEqual(replica);
		expect(
			replicateCvmResponseSchema.parse({ ...replica, manifest_version: null })
				.manifest_version,
		).toBeNull();
	});
});
