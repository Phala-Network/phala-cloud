import { afterAll, beforeAll, expect, test } from "bun:test";
import {
	chmod,
	mkdir,
	mkdtemp,
	realpath,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

const node = Bun.which("node");
const posixTest = test.skipIf(!node || process.platform === "win32");
let runtime: string;
let bundle: Blob;

beforeAll(async () => {
	if (!node || process.platform === "win32") return;
	// Resolve the runtime behind wrappers such as Vite+ before isolating PATH.
	runtime = (await Bun.$`${node} -p process.execPath`.text()).trim();
	const build = await Bun.build({
		entrypoints: [join(import.meta.dir, "../../src/index.ts")],
		target: "node",
		define: { __GIT_INFO__: JSON.stringify("+test-build") },
	});
	bundle = build.outputs[0];
});

const tempDirs: string[] = [];
afterAll(async () => {
	await Promise.all(
		tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

async function installFixture(prefix: string) {
	const root = join(prefix, "lib", "node_modules");
	const packageDir = join(root, "phala");
	const entry = join(prefix, "bin", "phala");
	await mkdir(join(packageDir, "dist"), { recursive: true });
	await mkdir(join(prefix, "bin"), { recursive: true });
	const script = join(packageDir, "dist", "index.js");
	await Bun.write(script, bundle);
	await chmod(script, 0o755);
	await writeFile(
		join(packageDir, "package.json"),
		'{"name":"phala","type":"module","version":"1.1.19"}',
	);
	await symlink("../lib/node_modules/phala/dist/index.js", entry);
	return { entry, root };
}

async function setup(
	npmTarget: "current" | "other",
	{ reportRoot = true, aliasRoot = false } = {},
) {
	const dir = await realpath(
		await mkdtemp(join(tmpdir(), "phala-self-update-")),
	);
	tempDirs.push(dir);
	const current = await installFixture(join(dir, "fnm installation"));
	const other = await installFixture(join(dir, "vite-plus installation"));
	const bin = join(dir, "bin");
	await mkdir(bin);
	await symlink(runtime, join(bin, "node"));
	const npmRoot = npmTarget === "current" ? current.root : other.root;
	const npmAlias = join(dir, "npm global root");
	if (aliasRoot) await symlink(npmRoot, npmAlias);
	const npm = join(bin, "npm");
	await writeFile(
		npm,
		`#!/bin/sh
case "$1 $2" in
  'root -g') ${reportRoot ? `printf '%s\\n' "$TEST_NPM_ROOT"` : "exit 1"} ;;
  'i -g')
    printf '%s\\n' '{"name":"phala","type":"module","version":"1.3.0"}' > "$TEST_NPM_ROOT/phala/package.json" || exit 1
    printf '%s\\n' 'changed 1 package'
    ;;
  *) exit 1 ;;
esac
`,
	);
	await chmod(npm, 0o755);
	const registry = join(dir, "registry.mjs");
	await writeFile(
		registry,
		`globalThis.fetch = async (url) => {
  if (url !== "https://registry.npmjs.org/phala") throw new Error("Unexpected URL: " + url);
  return Response.json({ "dist-tags": { latest: "1.3.0" } });
};\n`,
	);

	async function run(entry: string, ...args: string[]) {
		const child = Bun.spawn([runtime, "--import", registry, entry, ...args], {
			cwd: dir,
			env: {
				PATH: [bin, dirname(other.entry)].join(delimiter),
				PHALA_CLOUD_DIR: join(dir, "state"),
				PHALA_DISABLE_UPDATE_CHECK: "1",
				TEST_NPM_ROOT: aliasRoot ? npmAlias : npmRoot,
			},
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
		});
		const [code, stdout, stderr] = await Promise.all([
			child.exited,
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		return { code, stdout, stderr };
	}

	return { current, other, run };
}

posixTest(
	"regression: npm cannot update a different global Phala installation",
	async () => {
		const { current, other, run } = await setup("other");
		const result = await run(current.entry, "self", "update", "--yes");
		expect(result.code).toBe(1);
		expect(result.stderr).toContain(current.entry);
		expect(result.stderr).toContain(other.root);
		expect(result.stdout + result.stderr).not.toContain("Update completed");
		expect((await run(current.entry, "--version")).stdout.trim()).toBe(
			"v1.1.19+test-build",
		);
		expect((await run(other.entry, "--version")).stdout.trim()).toBe(
			"v1.1.19+test-build",
		);
	},
);

posixTest(
	"regression: npm success does not count when only the other CLI on PATH was updated",
	async () => {
		const { current, other, run } = await setup("other", { reportRoot: false });
		const result = await run(
			current.entry,
			"self",
			"update",
			"--yes",
			"--json",
		);
		expect(result.code).toBe(1);
		expect(JSON.parse(result.stdout)).toMatchObject({
			success: false,
			details: {
				entryPath: current.entry,
				installedVersion: "1.1.19",
				expectedVersion: "1.3.0",
			},
		});
		expect((await run(current.entry, "--version")).stdout.trim()).toBe(
			"v1.1.19+test-build",
		);
		expect((await run(other.entry, "--version")).stdout.trim()).toBe(
			"v1.3.0+test-build",
		);
	},
);

posixTest(
	"reports success when npm updates the original entry through a symlinked global root",
	async () => {
		const { current, other, run } = await setup("current", { aliasRoot: true });
		const result = await run(
			current.entry,
			"self",
			"update",
			"--yes",
			"--json",
		);
		expect(result.code).toBe(0);
		expect(JSON.parse(result.stdout)).toMatchObject({
			success: true,
			currentVersion: "1.1.19",
			installedVersion: "1.3.0",
		});
		expect(result.stderr).toContain("changed 1 package");
		expect((await run(current.entry, "--version")).stdout.trim()).toBe(
			"v1.3.0+test-build",
		);
		expect((await run(other.entry, "--version")).stdout.trim()).toBe(
			"v1.1.19+test-build",
		);
	},
);

posixTest(
	"dry run does not install or reject an npm target from another environment",
	async () => {
		const { current, other, run } = await setup("other");
		const result = await run(
			current.entry,
			"self",
			"update",
			"--dry-run",
			"--json",
		);
		expect(result.code).toBe(0);
		expect(JSON.parse(result.stdout)).toMatchObject({
			success: true,
			dryRun: true,
			command: "npm i -g phala@latest",
		});
		expect((await run(current.entry, "--version")).stdout.trim()).toBe(
			"v1.1.19+test-build",
		);
		expect((await run(other.entry, "--version")).stdout.trim()).toBe(
			"v1.1.19+test-build",
		);
	},
);
