import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestScopes } from "@/src/test-utils/request-scopes";

type Recorded = { path: string; query: string; version: string | null };
// Each test records into its own log, so the tests can run concurrently.
const scopes = new RequestScopes<Recorded[]>();
const dir = mkdtempSync(join(tmpdir(), "phala-cvm-detail-"));
let server: ReturnType<typeof Bun.serve>;
beforeAll(() => {
	server = Bun.serve({
		port: 0,
		fetch(request) {
			const url = new URL(request.url);
			const requests = scopes.take(url);
			requests.push({
				path: url.pathname,
				query: url.search,
				version: request.headers.get("X-Phala-Version"),
			});
			if (url.pathname.endsWith("/gpu-status")) {
				if (url.pathname.includes("cpu-only"))
					return Response.json({ detail: "Not found" }, { status: 404 });
				return Response.json({
					observed: [{ slot: "0000:01:00.0", cc_mode: "on" }],
				});
			}
			return Response.json({
				id: "cvm-123",
				name: "my-app",
				app_id: "abc",
				status: "running",
				resource: {
					vcpu: 2,
					memory_in_mb: 1536,
					memory_in_gb: 2,
					disk_in_gb: 20,
				},
				gateway: {},
				gpu: { product_id: null, gpus: 1, cc_mode: { expected: "on" } },
				...(url.searchParams.has("include_compose")
					? {
							compose_file: url.pathname.endsWith("/string-compose")
								? "services:\n  app:\n    image: example/image:latest"
								: { services: { app: { image: "example/image:latest" } } },
						}
					: {}),
			});
		},
	});
});
afterAll(() => {
	server.stop(true);
	rmSync(dir, { recursive: true, force: true });
});

/** A fresh request log and a CLI runner whose API calls land in it. */
function scope() {
	const requests: Recorded[] = [];
	const prefix = scopes.add(requests);
	const cloudDir = mkdtempSync(join(dir, "scope-"));
	return {
		requests,
		run: (...args: string[]) => run(prefix, cloudDir, ...args),
	};
}

async function run(prefix: string, cloudDir: string, ...args: string[]) {
	const proc = Bun.spawn(["bun", "src/index.ts", ...args], {
		cwd: process.cwd(),
		env: {
			...process.env,
			PHALA_CLOUD_API_KEY: "test-key",
			PHALA_CLOUD_API_PREFIX: `http://127.0.0.1:${server.port}${prefix}/api/v1`,
			PHALA_CLOUD_REQUESTS_PER_MINUTE: "60000",
			PHALA_CLOUD_DIR: cloudDir,
			PHALA_DISABLE_UPDATE_CHECK: "1",
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exit] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exit };
}

describe("CVM detail HTTP requests", () => {
	test.concurrent("default version and explicit compose opt-in", async () => {
		const { requests, run } = scope();
		const old = await run(
			"cvms",
			"get",
			"my-app",
			"--api-version",
			"2026-06-23",
			"--json",
		);
		expect(old.exit).toBe(0);
		expect(requests[0]).toEqual({
			path: "/api/v1/cvms/my-app",
			query: "",
			version: "2026-06-23",
		});
		const detail = await run("cvms", "get", "my-app", "--json");
		expect(detail.exit).toBe(0);
		expect(requests[1]).toEqual({
			path: "/api/v1/cvms/my-app",
			query: "",
			version: "2026-11-11",
		});
		expect(JSON.parse(detail.stdout).resource.memory_in_mb).toBe(1536);
		expect(JSON.parse(detail.stdout)).not.toHaveProperty("compose_file");
		const compose = await run(
			"cvms",
			"get",
			"my-app",
			"--api-version",
			"2026-11-11",
			"--include-compose",
			"--json",
		);
		expect(compose.exit).toBe(0);
		expect(requests[2]?.query).toBe("?include_compose=true");
		expect(JSON.parse(compose.stdout).compose_file).toEqual({
			services: { app: { image: "example/image:latest" } },
		});
		expect(requests).toHaveLength(3);
	});
	test.concurrent("text output displays requested compose objects and strings", async () => {
		const { run } = scope();
		for (const id of ["my-app", "string-compose"]) {
			const result = await run(
				"cvms",
				"get",
				id,
				"--api-version",
				"2026-11-11",
				"--include-compose",
			);
			expect(result.exit).toBe(0);
			expect(result.stdout).toContain("Compose:");
			expect(result.stdout).toContain("example/image:latest");
		}
	});
	test.concurrent("gpu-status makes a separate request and reports CPU 404", async () => {
		const { requests, run } = scope();
		const gpu = await run("cvms", "gpu-status", "my-app", "--json");
		expect(gpu.exit).toBe(0);
		expect(JSON.parse(gpu.stdout).observed).toEqual([
			{ slot: "0000:01:00.0", cc_mode: "on" },
		]);
		expect(requests[0]?.path).toBe("/api/v1/cvms/my-app/gpu-status");
		const cpu = await run("cvms", "gpu-status", "cpu-only", "--json");
		expect(cpu.exit).toBe(1);
		expect(JSON.parse(cpu.stdout).success).toBe(false);
	});
});
