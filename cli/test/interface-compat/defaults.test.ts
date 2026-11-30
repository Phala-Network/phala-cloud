/**
 * Default Behavior Tests
 *
 * Validates behavioral defaults that aren't flags or help text.
 */

import { describe, test, expect, setDefaultTimeout } from "bun:test";
import { runCommand } from "./helpers/command-runner";

// Tests run concurrently and queue for CLI process slots, so a test's clock
// includes the wait; leave room for a small CI runner.
setDefaultTimeout(30_000);

describe.concurrent("CLI Interface Compatibility - Default Values (v1.0.40 baseline)", () => {
	test("cvms create is removed", async () => {
		const result = await runCommand("cvms create --help");
		expect(result.stdout).not.toContain("create");
	});
});
