import { describe, expect, test } from "bun:test";
import { helpTopics } from "./topics.generated";

describe("generated help topics", () => {
	test("envs topic documents KMS contract slugs", () => {
		expect(helpTopics.envs.content).toContain("eth");
		expect(helpTopics.envs.content).toContain("fast-eth");
		expect(helpTopics.envs.content).toContain("base");
	});
});
