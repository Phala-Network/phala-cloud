import { describe, expect, test } from "bun:test";
import { gpuPolicyGroup, resetMeta, setMeta, showMeta } from "./command";

describe("phala gpu-policy command metadata", () => {
	test("the group and every subcommand ship as stable", () => {
		expect(gpuPolicyGroup.meta.stability).toBe("stable");
		for (const meta of [showMeta, setMeta, resetMeta]) {
			expect(meta.stability).toBe("stable");
		}
	});
});
