import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VERIFY_URL = "https://cloud.example.com/cli/verify?code=ABCD-EFGH";
const dir = mkdtempSync(join(tmpdir(), "phala-refresh-"));
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const { pathname } = new URL(request.url);
		if (pathname.endsWith("/auth/device/code")) {
			return Response.json({
				device_code: "device",
				user_code: "ABCD-EFGH",
				verification_uri: "https://cloud.example.com/cli/verify",
				verification_uri_complete: VERIFY_URL,
				expires_in: 60,
				interval: 0.01,
			});
		}
		// Stop at the first poll: the URL has been printed by then.
		return Response.json(
			{ detail: { error: "access_denied" } },
			{ status: 400 },
		);
	},
});

afterAll(() => {
	server.stop(true);
	rmSync(dir, { recursive: true, force: true });
});

// Without the workspace in the URL, the verification page lets the user pick
// any workspace for the new token.
test("profiles refresh asks for a token in the profile's workspace", async () => {
	const api = `http://127.0.0.1:${server.port}/api/v1`;
	writeFileSync(
		join(dir, "credentials.json"),
		JSON.stringify({
			schema_version: 1,
			current_profile: "alpha",
			profiles: {
				alpha: {
					token: "",
					api_prefix: api,
					workspace: { name: "Alpha", slug: "alpha-ws" },
					user: { username: "alice" },
					updated_at: "2026-01-01T00:00:00.000Z",
				},
			},
		}),
	);

	const child = Bun.spawn(
		[process.execPath, "src/index.ts", "profiles", "refresh", "--no-open"],
		{
			cwd: join(import.meta.dir, "../.."),
			env: {
				...process.env,
				PHALA_CLOUD_API_PREFIX: api,
				PHALA_CLOUD_DIR: dir,
				PHALA_DISABLE_UPDATE_CHECK: "1",
			},
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const stdout = await new Response(child.stdout).text();
	await child.exited;

	expect(stdout).toContain(`${VERIFY_URL}&workspace=alpha-ws`);
});
