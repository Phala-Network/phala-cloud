import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the built CLI with Node, as users do: how process.stdout behaves on a
// pipe differs between runtimes. Build first with `bun run build`.
const cli = join(import.meta.dir, "../../dist/index.js");
const dir = mkdtempSync(join(tmpdir(), "phala-exit-"));

// The CLI caps its wait for a stuck reader at 5 seconds.
const WELL_BELOW_CAP_MS = 4000;

let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const size = Number(url.searchParams.get("size"));
			await Bun.sleep(Number(url.searchParams.get("delay") ?? 0));
			return new Response("x".repeat(size), {
				headers: {
					"content-type": "text/plain",
					"x-padding": "p".repeat(1000),
				},
			});
		},
	});
});

afterAll(() => {
	server.stop(true);
	rmSync(dir, { recursive: true, force: true });
});

// Pipes `phala api` into `reader` through a real shell pipe.
async function pipeInto(args: string, reader: string) {
	const out = join(dir, "out");
	const started = performance.now();
	const child = Bun.spawn(
		[
			"bash",
			"-c",
			`node "$CLI" api ${args} | { ${reader}; } > "$OUT"; exit "\${PIPESTATUS[0]}"`,
		],
		{
			env: {
				...process.env,
				CLI: cli,
				OUT: out,
				PHALA_CLOUD_API_KEY: "test-key",
				PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}/api/v1`,
				PHALA_DISABLE_UPDATE_CHECK: "1",
				PHALA_CLOUD_DIR: dir,
			},
			stdin: "ignore",
			stderr: "pipe",
		},
	);
	const [code, stderr] = await Promise.all([
		child.exited,
		new Response(child.stderr).text(),
	]);
	return {
		code,
		stderr,
		stdout: readFileSync(out, "utf8"),
		elapsed: performance.now() - started,
	};
}

describe.skipIf(process.platform === "win32")("exit with piped output", () => {
	test("exits as soon as a slow reader has taken the last small write", async () => {
		// The headers and the body together exceed a 64 KiB pipe buffer, while
		// no single write does.
		const result = await pipeInto("'/x?size=65500' -i", "sleep 1; cat");
		expect(result.code).toBe(0);
		expect(result.stdout.endsWith(`\n${"x".repeat(65500)}\n`)).toBe(true);
		expect(result.elapsed).toBeLessThan(WELL_BELOW_CAP_MS);
	}, 20000);

	test("delivers output much larger than the pipe buffer to a slow reader", async () => {
		const result = await pipeInto("'/x?size=1048576'", "sleep 1; cat");
		expect(result.code).toBe(0);
		expect(result.stdout.length).toBe(1048577);
		expect(result.elapsed).toBeLessThan(WELL_BELOW_CAP_MS);
	}, 20000);

	test("ends quietly when the reader stops reading early", async () => {
		const result = await pipeInto("'/x?size=1048576'", "head -c 10");
		expect(result.stderr).toBe("");
		expect(result.code).toBe(0);
		expect(result.elapsed).toBeLessThan(WELL_BELOW_CAP_MS);
	}, 20000);

	test("ends quietly when the reader is gone before the first write", async () => {
		const result = await pipeInto("'/x?size=10&delay=500'", "true");
		expect(result.stderr).toBe("");
		expect(result.code).toBe(0);
		expect(result.elapsed).toBeLessThan(WELL_BELOW_CAP_MS);
	}, 20000);
});
