import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "phala-login-"));
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch() {
		return Response.json({ detail: "Invalid API key" }, { status: 401 });
	},
});

afterAll(() => {
	server.stop(true);
	rmSync(dir, { recursive: true, force: true });
});

test("login with a key the server rejects fails and saves nothing", async () => {
	const child = Bun.spawn(
		[process.execPath, "src/index.ts", "login", "phak_rejected"],
		{
			cwd: join(import.meta.dir, "../.."),
			env: {
				...process.env,
				PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
				PHALA_CLOUD_DIR: dir,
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

	expect(stderr).toContain("Invalid API key");
	expect(stdout).not.toContain("Welcome");
	expect(code).toBe(1);
	expect(existsSync(join(dir, "credentials.json"))).toBe(false);
});
