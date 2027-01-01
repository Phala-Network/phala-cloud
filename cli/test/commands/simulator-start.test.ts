import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let home: string;
let versionDir: string;

// An installed simulator that exits at once, under a throwaway HOME and temp
// directory.
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "sim-"));
	versionDir = join(home, ".phala-cloud", "simulator", "0.5.3");
	mkdirSync(versionDir, { recursive: true });
	writeFileSync(join(versionDir, "dstack-simulator"), "#!/bin/sh\nexit 0\n", {
		mode: 0o755,
	});
});

afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("phala simulator start", () => {
	test("gives the export commands to run and claims no more", async () => {
		const child = Bun.spawn(
			[process.execPath, "src/index.ts", "simulator", "start"],
			{
				cwd: join(import.meta.dir, "../.."),
				env: {
					...process.env,
					HOME: home,
					TMPDIR: home,
					PHALA_CLOUD_DIR: join(home, ".phala-cloud"),
					PHALA_DISABLE_UPDATE_CHECK: "1",
				},
				stdin: "ignore",
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [code, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);

		expect(code).toBe(0);
		expect(stdout).toBe(
			`  export DSTACK_SIMULATOR_ENDPOINT=${join(versionDir, "dstack.sock")}\n` +
				`  export TAPPD_SIMULATOR_ENDPOINT=${join(versionDir, "tappd.sock")}\n`,
		);
		expect(stderr).toContain("run these commands in your shell");
		expect(stderr).not.toContain("current process");
	});
});
