import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CommandContext } from "@/src/core/types";
import { sshKeysCertificateCommand } from "@/src/commands/ssh-keys/certificate";
import { sshCommand } from "./index";

const APP_ID = "a".repeat(40);
const CVM_API_ID = `app_${APP_ID}`;
const CERTIFICATE_MODE_COMPOSE = `services:
  dev-box:
    image: example.com/dev-box:unreleased
    privileged: true
    pid: host
    network_mode: host
    uts: host
    environment:
      SSH_USER_CA_KEYS: ssh-ed25519 AAAA
`;

function runSshKeygen(args: string[], cwd: string): void {
	const result = spawnSync("ssh-keygen", args, { cwd, encoding: "utf8" });
	if (result.error || result.status !== 0) {
		throw new Error(
			result.stderr || result.error?.message || "ssh-keygen failed",
		);
	}
}

function makeContext(
	directory: string,
	options: { readonly id?: string; readonly gateway?: string } = {},
): {
	context: CommandContext;
	readOutput: () => string;
	readErrors: () => string;
} {
	let output = "";
	let errors = "";
	const context: CommandContext = {
		argv: [],
		rawFlags: {},
		rawPositionals: [],
		cwd: directory,
		env: {
			PHALA_CLOUD_API_KEY: "test-api-token",
			PHALA_CLOUD_API_PREFIX: "https://api.test/api/v1",
			PHALA_CLOUD_REQUESTS_PER_MINUTE: "60000",
		},
		stdout: {
			write: (chunk: string) => {
				output += chunk;
				return true;
			},
		} as unknown as NodeJS.WriteStream,
		stderr: {
			write: (chunk: string) => {
				errors += chunk;
				return true;
			},
		} as unknown as NodeJS.WriteStream,
		stdin: {} as NodeJS.ReadStream,
		projectConfig: {},
		cvmId: { id: options.id ?? APP_ID },
		success: (data) => {
			output += `${JSON.stringify(data)}\n`;
		},
		fail: (message) => {
			errors += `${message}\n`;
		},
		failWithError: (error) => {
			errors += `${error instanceof Error ? error.message : String(error)}\n`;
		},
	};
	void options.gateway;
	return { context, readOutput: () => output, readErrors: () => errors };
}

function createApiFixture(directory: string, expirations: number[]) {
	const userKey = path.join(directory, "identity");
	const caKey = path.join(directory, "test-ca");
	runSshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", userKey], directory);
	runSshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", caKey], directory);
	const publicKey = fs.readFileSync(`${userKey}.pub`, "utf8").trim();
	let issueCount = 0;
	const uploadedPublicKeys: string[] = [];
	const originalFetch = globalThis.fetch;
	globalThis.fetch = (async (input, init) => {
		const url = new URL(
			typeof input === "string"
				? input
				: input instanceof URL
					? input.href
					: input.url,
		);
		const method = init?.method ?? "GET";
		if (url.pathname.endsWith(`/cvms/${CVM_API_ID}/compose_file`)) {
			return Response.json({ docker_compose_file: CERTIFICATE_MODE_COMPOSE });
		}
		if (url.pathname.endsWith(`/cvms/${CVM_API_ID}/ssh-certificates`)) {
			const request = JSON.parse(String(init?.body)) as { public_key: string };
			uploadedPublicKeys.push(request.public_key);
			issueCount += 1;
			const principal = String.fromCharCode(
				"a".charCodeAt(0) + issueCount + 1,
			).repeat(40);
			const signingDirectory = path.join(directory, "server");
			fs.mkdirSync(signingDirectory, { recursive: true });
			const signingPublicKey = path.join(
				signingDirectory,
				`user-${issueCount}.pub`,
			);
			fs.writeFileSync(signingPublicKey, `${request.public_key}\n`);
			runSshKeygen(
				[
					"-q",
					"-s",
					caKey,
					"-I",
					`issue-${issueCount}`,
					"-n",
					principal,
					"-V",
					"+1h",
					signingPublicKey,
				],
				signingDirectory,
			);
			const certificate = fs
				.readFileSync(
					path.join(signingDirectory, `user-${issueCount}-cert.pub`),
					"utf8",
				)
				.trim();
			return Response.json({
				certificate,
				expires_at: new Date(
					Date.now() + (expirations[issueCount - 1] ?? 3_600_000),
				).toISOString(),
				app_id: APP_ID,
				principal,
				principal_type: "instance_id",
				key_id: "test-ca",
			});
		}
		if (url.pathname.endsWith(`/cvms/${CVM_API_ID}`) && method === "GET") {
			return Response.json({
				id: APP_ID,
				name: "test-cvm",
				app_id: APP_ID,
				vm_uuid: "vm-stable-id",
				resource: { memory_in_mb: 1024 },
				status: "running",
				gateway: { base_domain: "gateway.test" },
				finality_wait: null,
				finality_failure: null,
			});
		}
		return new Response(
			`Unexpected test API request: ${method} ${url.pathname}`,
			{
				status: 500,
			},
		);
	}) as typeof fetch;
	return {
		userKey,
		publicKey,
		uploadedPublicKeys,
		getIssueCount: () => issueCount,
		restoreFetch: () => {
			globalThis.fetch = originalFetch;
		},
	};
}

function sshInput(
	overrides: Partial<Parameters<typeof sshCommand.run>[0]> = {},
) {
	return {
		port: "443",
		timeout: "30",
		verbose: false,
		certificate: false,
		dryRun: true,
		...overrides,
	} as Parameters<typeof sshCommand.run>[0];
}

describe("SSH certificate command flow", () => {
	test("explicit certificate mode honors the gateway override, signs only -i public key, and routes by returned principal", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-command-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		try {
			const { context, readOutput, readErrors } = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({
					certificate: true,
					gatewayDomain: "manual.gateway.test",
					"--": ["-i", api.userKey],
				}),
				context,
			);
			if (code !== 0) throw new Error(readErrors());
			expect(readErrors()).toBe("");
			expect(readOutput()).toContain(
				`root@${"c".repeat(40)}-22.manual.gateway.test`,
			);
			expect(readOutput()).toContain("CertificateFile=");
			expect(api.uploadedPublicKeys).toEqual([api.publicKey]);
			expect(api.uploadedPublicKeys[0]).not.toContain("PRIVATE KEY");
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("keeps the legacy --gateway path offline and usable without certificate APIs", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-legacy-"),
		);
		const originalFetch = globalThis.fetch;
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			throw new Error("legacy offline SSH must not request the API");
		}) as unknown as typeof fetch;
		try {
			const { context, readOutput } = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ gatewayDomain: "legacy.gateway.test" }),
				context,
			);
			expect(code).toBe(0);
			expect(fetchCalls).toBe(0);
			expect(readOutput()).toContain(`root@${APP_ID}-22.legacy.gateway.test`);
			expect(readOutput()).not.toContain("CertificateFile=");
		} finally {
			globalThis.fetch = originalFetch;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("auto-renews at the 300-second boundary and safely updates its own exported file afterward", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-renew-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [300_000, 3_600_000]);
		try {
			const { context: nativeContext, readErrors: readNativeErrors } =
				makeContext(directory);
			const nativeInput = {
				keyFile: api.userKey,
			} as Parameters<typeof sshKeysCertificateCommand.run>[0];
			const firstCode = await sshKeysCertificateCommand.run(
				nativeInput,
				nativeContext,
			);
			if (firstCode !== 0) throw new Error(readNativeErrors());
			const nativeCertificatePath = `${api.userKey}-cert.pub`;
			const firstExport = fs.readFileSync(nativeCertificatePath, "utf8");

			const { context: sshContext, readOutput: readSshOutput } =
				makeContext(directory);
			const connectCode = await sshCommand.run(
				sshInput({ "--": ["-i", api.userKey] }),
				sshContext,
			);
			expect(connectCode).toBe(0);
			expect(api.getIssueCount()).toBe(2);
			expect(readSshOutput()).toContain(
				`root@${"d".repeat(40)}-22.gateway.test`,
			);
			expect(fs.readFileSync(nativeCertificatePath, "utf8")).toBe(firstExport);

			fs.writeFileSync(nativeCertificatePath, "unrelated contents\n");
			const failedRenewal = makeContext(directory);
			const failedCode = await sshKeysCertificateCommand.run(
				nativeInput,
				failedRenewal.context,
			);
			expect(failedCode).toBe(1);
			expect(failedRenewal.readErrors()).toContain(
				"overwrite an unrelated file",
			);
			expect(fs.readFileSync(nativeCertificatePath, "utf8")).toBe(
				"unrelated contents\n",
			);

			fs.writeFileSync(nativeCertificatePath, firstExport);
			const renewalContext = makeContext(directory).context;
			const renewedCode = await sshKeysCertificateCommand.run(
				nativeInput,
				renewalContext,
			);
			expect(renewedCode).toBe(0);
			expect(api.getIssueCount()).toBe(2);
			expect(fs.readFileSync(nativeCertificatePath, "utf8")).not.toBe(
				firstExport,
			);
			expect(fs.statSync(nativeCertificatePath).mode & 0o777).toBe(0o600);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});
});
