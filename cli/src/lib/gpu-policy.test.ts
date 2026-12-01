import { describe, expect, test } from "bun:test";
import {
	describeGpuPolicy,
	gpuPolicyConfiguration,
	gpuPolicyEquals,
	gpuPolicyFromDeployFlags,
	gpuPolicyTradeOffs,
	osSupportsRequirements,
	parseGpuPolicyJson,
	readDeclaredGpuPolicy,
} from "./gpu-policy";

describe("gpuPolicyEquals", () => {
	test("ignores key order", () => {
		expect(
			gpuPolicyEquals(
				{ allow_devtools: true, attest_gpu: false },
				{ attest_gpu: false, allow_devtools: true },
			),
		).toBe(true);
	});

	test("compares the key set, not only the effective values", () => {
		expect(
			gpuPolicyEquals(
				{ attest_gpu: false },
				{ attest_gpu: false, allow_devtools: false },
			),
		).toBe(false);
	});

	test("an absent policy only equals an absent policy", () => {
		expect(gpuPolicyEquals(undefined, undefined)).toBe(true);
		expect(gpuPolicyEquals(undefined, {})).toBe(false);
	});
});

describe("gpuPolicyConfiguration", () => {
	test.each([
		[undefined, "default"],
		[{ attest_gpu: false }, "attestation-off"],
		[{ attest_gpu: false, allow_devtools: true }, "devtools"],
		[{ attest_gpu: true }, "custom"],
		[{}, "default"],
	] as const)("maps %p to %s", (policy, expected) => {
		expect(gpuPolicyConfiguration(policy)).toBe(expected);
	});

	test("labels a stored {} as the default policy", () => {
		expect(describeGpuPolicy({})).toBe(
			"Default (GPU attestation on), stored as {}",
		);
	});

	test("shows a custom policy in full", () => {
		expect(describeGpuPolicy({ allow_debug: true })).toBe(
			'Custom policy: {"allow_debug":true}',
		);
	});
});

describe("gpuPolicyTradeOffs", () => {
	test("warns about memory confidentiality only for DevTools", () => {
		expect(
			gpuPolicyTradeOffs({ allow_devtools: true, attest_gpu: false }),
		).toEqual([
			"DevTools: GPU memory is not confidential and GPU attestation is skipped.",
		]);
		expect(gpuPolicyTradeOffs({ attest_gpu: false })).toEqual([
			"GPU attestation is skipped.",
		]);
		expect(gpuPolicyTradeOffs(undefined)).toEqual([]);
	});
});

describe("parseGpuPolicyJson", () => {
	test("returns the object as written, without defaults", () => {
		const policy = parseGpuPolicyJson('{"attest_gpu": true}', "policy.json");
		expect(policy).toEqual({ attest_gpu: true });
		expect(Object.keys(policy)).toEqual(["attest_gpu"]);
	});

	test.each([
		"{}",
		"null",
		'{"rego": null}',
		'{"rego": ""}',
		'{"attest_gpu": null}',
		'{"attest_gpu": 1}',
		'{"unknown": true}',
	])("rejects %s", (text) => {
		expect(() => parseGpuPolicyJson(text, "policy.json")).toThrow();
	});
});

describe("gpuPolicyFromDeployFlags", () => {
	test("returns undefined without a flag", () => {
		expect(gpuPolicyFromDeployFlags({})).toBeUndefined();
	});

	test("returns a fresh preset object", () => {
		const first = gpuPolicyFromDeployFlags({ gpuPolicy: "devtools" });
		expect(first).toEqual({ allow_devtools: true, attest_gpu: false });
		expect(first).not.toBe(gpuPolicyFromDeployFlags({ gpuPolicy: "devtools" }));
	});

	test("names the deploy file flag for an unknown preset", () => {
		expect(() => gpuPolicyFromDeployFlags({ gpuPolicy: "nope" })).toThrow(
			'Unknown GPU policy preset "nope". Use attestation-off or devtools, or pass --gpu-policy-file.',
		);
	});
});

describe("readDeclaredGpuPolicy", () => {
	test("reads an object or a JSON string compose file", () => {
		const compose = { requirements: { gpu_policy: { attest_gpu: false } } };
		expect(readDeclaredGpuPolicy(compose)).toEqual({ attest_gpu: false });
		expect(readDeclaredGpuPolicy(JSON.stringify(compose))).toEqual({
			attest_gpu: false,
		});
	});

	test("returns undefined when nothing is declared", () => {
		expect(readDeclaredGpuPolicy(undefined)).toBeUndefined();
		expect(readDeclaredGpuPolicy("services:\n  app: {}")).toBeUndefined();
		expect(readDeclaredGpuPolicy({ requirements: {} })).toBeUndefined();
	});
});

describe("osSupportsRequirements", () => {
	test.each([
		["dstack-0.6.5", true],
		["dstack-nvidia-0.5.3", false],
		["dstack-1.0.0", true],
		["custom-image", undefined],
		[null, undefined],
	] as const)("%p -> %p", (name, expected) => {
		expect(osSupportsRequirements(name)).toBe(expected);
	});
});
