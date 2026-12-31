import { describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cpCommand } from "@/src/commands/cp";
import { DEV_BOX_IMAGE } from "@/src/commands/deploy/dev-box";
import { sshKeysCertificateCommand } from "@/src/commands/ssh-keys/certificate";
import { setJsonMode } from "@/src/core/json-mode";
import type { CommandContext } from "@/src/core/types";
import { logger } from "@/src/utils/logger";
import { sshCertificateFileOption } from "@/src/utils/ssh-certificates";
import * as sshUtils from "@/src/utils/ssh-utils";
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

function createApiFixture(
	directory: string,
	expirations: number[],
	initialInstanceId?: string,
	legacyDevOs = false,
) {
	let currentInstanceId = initialInstanceId;
	const userKey = path.join(directory, "identity");
	const caKey = path.join(directory, "test-ca");
	runSshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", userKey], directory);
	runSshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", caKey], directory);
	const publicKey = fs.readFileSync(`${userKey}.pub`, "utf8").trim();
	const platformCa = fs.readFileSync(`${caKey}.pub`, "utf8").trim();
	let issueCount = 0;
	let composeDenied = false;
	let compose = CERTIFICATE_MODE_COMPOSE.replace(
		"ssh-ed25519 AAAA",
		platformCa,
	);
	let rejectedKey: string | undefined;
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
		if (url.pathname.endsWith("/auth/me")) {
			return Response.json({
				user: {
					id: "user-1",
					username: "tester",
					email: "tester@example.com",
					role: "user",
					avatar: "",
					email_verified: true,
					totp_enabled: false,
					has_backup_codes: false,
					flag_has_password: false,
				},
				workspace: {
					id: "workspace-1",
					name: "Test",
					slug: "test",
					tier: "free",
					role: "owner",
				},
				credits: {
					balance: "0",
					granted_balance: "0",
					is_post_paid: false,
					outstanding_amount: null,
				},
			});
		}
		if (url.pathname.endsWith(`/cvms/${CVM_API_ID}/compose_file`)) {
			if (composeDenied)
				return Response.json({ message: "Forbidden" }, { status: 403 });
			return Response.json({ docker_compose_file: compose });
		}
		if (url.pathname.endsWith(`/cvms/${CVM_API_ID}/ssh-certificates`)) {
			const request = JSON.parse(String(init?.body)) as { public_key: string };
			uploadedPublicKeys.push(request.public_key);
			if (request.public_key === rejectedKey) {
				return Response.json(
					{
						error_code: "ERR-21-002",
						message: "SSH public key not authorized",
					},
					{ status: 403 },
				);
			}
			issueCount += 1;
			const principal =
				currentInstanceId ??
				(issueCount <= 4
					? String.fromCharCode("b".charCodeAt(0) + issueCount).repeat(40)
					: issueCount.toString(16).padStart(40, "0"));
			const expiresAtSeconds =
				Math.floor(Date.now() / 1000) +
				Math.floor((expirations[issueCount - 1] ?? 3_600_000) / 1000);
			const expiresAt = new Date(expiresAtSeconds * 1000);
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
					`${new Date(Date.now() - 300_000)
						.toISOString()
						.replace(/[T:-]/g, "")
						.replace(/\.\d{3}Z$/, "Z")}:${expiresAt
						.toISOString()
						.replace(/[T:-]/g, "")
						.replace(/\.\d{3}Z$/, "Z")}`,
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
				expires_at: expiresAt.toISOString(),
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
				instance_id: currentInstanceId,
				vm_uuid: "vm-stable-id",
				resource: { memory_in_mb: 1024 },
				status: "running",
				gateway: { base_domain: "gateway.test" },
				...(legacyDevOs
					? { os: { name: "dstack-dev-0.5.7", is_dev: true } }
					: {}),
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
		platformCa,
		setCompose: (value: string) => {
			compose = value;
		},
		denyCompose: () => {
			composeDenied = true;
		},
		rejectKey: (key: string) => {
			rejectedKey = key;
		},
		setCurrentInstanceId: (instanceId: string) => {
			currentInstanceId = instanceId;
		},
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
	test("SCP detects certificate mode and reuses the signed identity with a gateway override", async () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), "phala-scp-"));
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		try {
			const remote = `${CVM_API_ID}:/root/file.txt`;
			const input = cpCommand.schema.parse({
				source: "./file.txt",
				destination: remote,
				identity: api.userKey,
				dryRun: true,
			});
			const upload = makeContext(directory);
			const code = await cpCommand.run(input, upload.context);
			if (code !== 0) throw new Error(upload.readErrors());
			expect(upload.readOutput()).toContain(`-i ${api.userKey}`);
			expect(upload.readOutput()).toContain("CertificateFile=");
			expect(upload.readOutput()).toContain("-o IdentitiesOnly=yes");
			expect(upload.readOutput()).toContain(
				`./file.txt root@${"c".repeat(40)}-22.gateway.test:/root/file.txt`,
			);
			const download = makeContext(directory);
			const downloadCode = await cpCommand.run(
				{
					...input,
					source: remote,
					destination: "./file.txt",
					certificate: true,
					gatewayDomain: "manual.gateway.test:8443",
				},
				download.context,
			);
			if (downloadCode !== 0) throw new Error(download.readErrors());
			expect(download.readOutput()).toContain("-P 8443");
			expect(download.readOutput()).toContain("CertificateFile=");
			expect(download.readOutput()).toContain(
				`root@${"c".repeat(40)}-22.manual.gateway.test:/root/file.txt ./file.txt`,
			);
			expect(api.uploadedPublicKeys).toEqual([api.publicKey]);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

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

	test("uses a current instance principal to invalidate an older cached certificate", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-instance-id-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(
			directory,
			[3_600_000, 3_600_000],
			"c".repeat(40),
		);
		try {
			const first = makeContext(directory);
			const firstCode = await sshCommand.run(
				sshInput({ "--": [`-oIdentityFile=${api.userKey}`] }),
				first.context,
			);
			expect(firstCode).toBe(0);
			expect(api.uploadedPublicKeys).toEqual([api.publicKey]);

			api.setCurrentInstanceId("d".repeat(40));
			const second = makeContext(directory);
			const secondCode = await sshCommand.run(
				sshInput({ "--": ["-o", `IdentityFile ${api.userKey}`] }),
				second.context,
			);
			expect(secondCode).toBe(0);
			expect(api.getIssueCount()).toBe(2);
			expect(api.uploadedPublicKeys).toEqual([api.publicKey, api.publicKey]);
			expect(second.readOutput()).toContain(
				`root@${"d".repeat(40)}-22.gateway.test`,
			);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("uses the current instance principal when exporting a certificate", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-export-instance-id-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(
			directory,
			[3_600_000, 3_600_000],
			"c".repeat(40),
		);
		try {
			const input = {
				keyFile: api.userKey,
			} as Parameters<typeof sshKeysCertificateCommand.run>[0];
			const first = makeContext(directory);
			const firstCode = await sshKeysCertificateCommand.run(
				input,
				first.context,
			);
			expect(firstCode).toBe(0);

			api.setCurrentInstanceId("d".repeat(40));
			const second = makeContext(directory);
			const secondCode = await sshKeysCertificateCommand.run(
				input,
				second.context,
			);
			expect(secondCode).toBe(0);
			expect(api.getIssueCount()).toBe(2);
			expect(second.readOutput()).toContain(
				`root@${"d".repeat(40)}-22.gateway.test`,
			);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test.each([false, true])(
		"says whether the exported certificate is newly issued or cached (json: %p)",
		async (json) => {
			const directory = fs.mkdtempSync(
				path.join(os.tmpdir(), "phala-ssh-export-reused-"),
			);
			const previousCloudDir = process.env.PHALA_CLOUD_DIR;
			process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
			const api = createApiFixture(directory, [3_600_000], "c".repeat(40));
			const success = spyOn(logger, "success");
			const info = spyOn(logger, "info");
			setJsonMode(json);
			try {
				const input = {
					keyFile: api.userKey,
				} as Parameters<typeof sshKeysCertificateCommand.run>[0];
				const outputPath = `${api.userKey}-cert.pub`;
				const run = async () => {
					success.mockClear();
					info.mockClear();
					const { context, readOutput, readErrors } = makeContext(directory);
					const code = await sshKeysCertificateCommand.run(input, context);
					if (code !== 0) throw new Error(readErrors());
					return readOutput();
				};
				const issued = await run();
				const issuedMessages = success.mock.calls.map(([message]) => message);
				const cached = await run();
				expect(api.getIssueCount()).toBe(1);
				if (json) {
					expect(JSON.parse(issued).reused).toBe(false);
					expect(JSON.parse(cached).reused).toBe(true);
					return;
				}
				expect(issuedMessages).toEqual([
					`Wrote SSH certificate to ${outputPath}`,
				]);
				expect(success.mock.calls.map(([message]) => message)).toEqual([
					expect.stringMatching(
						/^Reused the cached SSH certificate \(issued earlier, valid until \S+\)\. It was not re-checked with Phala Cloud\.$/,
					),
				]);
				expect(info.mock.calls.map(([message]) => message)).toContain(
					`Certificate file: ${outputPath}`,
				);
				expect(cached).toContain(`root@${"c".repeat(40)}-22.gateway.test`);
			} finally {
				setJsonMode(false);
				success.mockRestore();
				info.mockRestore();
				api.restoreFetch();
				if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
				else process.env.PHALA_CLOUD_DIR = previousCloudDir;
				fs.rmSync(directory, { recursive: true, force: true });
			}
		},
	);

	test("falls back to plain SSH with a warning when compose access is denied", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-plain-"),
		);
		const api = createApiFixture(directory, []);
		using warning = spyOn(logger, "warn").mockImplementation(() => {});
		try {
			api.denyCompose();
			const result = makeContext(directory);
			expect(await sshCommand.run(sshInput(), result.context)).toBe(0);
			expect(result.readOutput()).toContain(`root@${APP_ID}-22.gateway.test`);
			expect(result.readOutput()).not.toContain("CertificateFile=");
			expect(warning).toHaveBeenCalledWith(
				expect.stringContaining("Trying plain SSH"),
			);
			expect(api.getIssueCount()).toBe(0);
		} finally {
			api.restoreFetch();
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	const LEGACY_BOX_COMPOSE = CERTIFICATE_MODE_COMPOSE.replace(
		"example.com/dev-box:unreleased",
		"ghcr.io/dstack-tee/dstack-dev-box:sha-7725235@sha256:0dc661ea51fcbd70007d117b9e60883d9a96bac510a80683f5bdd6b7947b0291",
	);

	test.each([
		[
			"a legacy dev box with plain keys",
			LEGACY_BOX_COMPOSE.replace(
				"SSH_USER_CA_KEYS: ssh-ed25519 AAAA",
				"SSH_AUTHORIZED_KEYS: ${DSTACK_AUTHORIZED_KEYS}",
			),
			0,
		],
		["a legacy dev box that is refused a certificate", LEGACY_BOX_COMPOSE, 1],
	])("connects to %s over plain SSH", async (_name, compose, attempts) => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-legacy-box-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, []);
		using _defaults = spyOn(sshUtils, "findDefaultSshKeys").mockReturnValue([
			api.userKey,
		]);
		using _warning = spyOn(logger, "warn").mockImplementation(() => {});
		try {
			api.setCompose(compose);
			api.rejectKey(api.publicKey);
			const result = makeContext(directory);
			const code = await sshCommand.run(sshInput(), result.context);
			if (code !== 0) throw new Error(result.readErrors());
			expect(result.readOutput()).toContain(`root@${APP_ID}-22.gateway.test`);
			expect(result.readOutput()).not.toContain("CertificateFile=");
			expect(api.uploadedPublicKeys).toHaveLength(attempts);
		} finally {
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	const OWN_CA =
		"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl";
	const ownCaCompose = CERTIFICATE_MODE_COMPOSE.replace(
		"ssh-ed25519 AAAA",
		OWN_CA,
	);

	test.each([
		["the key is not authorized for the CVM", true],
		["a platform certificate would be issued", false],
	])("uses plain SSH on a box with its own CA when %s", async (_n, refused) => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-own-ca-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		using warning = spyOn(logger, "warn").mockImplementation(() => {});
		using info = spyOn(logger, "info").mockImplementation(() => {});
		try {
			api.setCompose(ownCaCompose);
			if (refused) api.rejectKey(api.publicKey);
			const result = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ "--": ["-i", api.userKey] }),
				result.context,
			);
			if (code !== 0) throw new Error(result.readErrors());
			expect(result.readOutput()).toContain(`root@${APP_ID}-22.gateway.test`);
			expect(result.readOutput()).toContain(api.userKey);
			expect(result.readOutput()).not.toContain("CertificateFile=");
			expect(result.readOutput()).not.toContain("IdentitiesOnly");
			// Neither outcome is a problem on a box with its own CA, and such a
			// box reports no `enabled_ssh_access`.
			expect(warning).not.toHaveBeenCalled();
			expect(info).toHaveBeenCalledWith(
				expect.stringContaining("Connecting with your own key"),
			);
		} finally {
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("reports the refusal on a box the platform set up", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-platform-box-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, []);
		try {
			api.setCompose(`services:
  dev-box:
    image: ${DEV_BOX_IMAGE}
    restart: unless-stopped
    privileged: true
    pid: host
    network_mode: host
    uts: host
    environment:
      SSH_USER_CA_KEYS: ${api.platformCa.split(" ").slice(0, 2).join(" ")}
      SSH_PROXY_PROTOCOL: "true"
    volumes:
      - /:/host:rslave
      - /var/run/docker.sock:/var/run/docker.sock
      - /var/run/dstack.sock:/var/run/dstack.sock
      - /dev/pts:/dev/pts
      - ssh-host-keys:/etc/ssh/host-keys
      - home:/root
`);
			api.rejectKey(api.publicKey);
			using _defaults = spyOn(sshUtils, "findDefaultSshKeys").mockReturnValue([
				api.userKey,
			]);
			const result = makeContext(directory);
			const code = await sshCommand.run(sshInput(), result.context);
			expect(code).toBe(1);
			expect(result.readErrors()).toContain("SSH public key not authorized");
		} finally {
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test.each([
		["${MY_CA}", false],
		["$MY_CA", true],
	])(
		"uses the certificate when the CA is the variable %s",
		async (variable, certificate) => {
			const directory = fs.mkdtempSync(
				path.join(os.tmpdir(), "phala-ssh-variable-ca-"),
			);
			const previous = process.env.PHALA_CLOUD_DIR;
			process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
			const api = createApiFixture(directory, [3_600_000]);
			try {
				api.setCompose(
					CERTIFICATE_MODE_COMPOSE.replace("ssh-ed25519 AAAA", variable),
				);
				const result = makeContext(directory);
				const code = await sshCommand.run(
					sshInput({ certificate, "--": ["-i", api.userKey] }),
					result.context,
				);
				if (code !== 0) throw new Error(result.readErrors());
				expect(result.readOutput()).toContain("CertificateFile=");
			} finally {
				api.restoreFetch();
				if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
				else process.env.PHALA_CLOUD_DIR = previous;
				fs.rmSync(directory, { recursive: true, force: true });
			}
		},
	);

	test("warns when a CVM has neither SSH access nor an SSH CA", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-disabled-"),
		);
		const api = createApiFixture(directory, []);
		using warning = spyOn(logger, "warn").mockImplementation(() => {});
		try {
			api.setCompose("services:\n  app:\n    image: nginx\n");
			const result = makeContext(directory);
			expect(await sshCommand.run(sshInput(), result.context)).toBe(0);
			expect(warning).toHaveBeenCalledWith(
				expect.stringContaining("no SSH access enabled"),
			);
		} finally {
			api.restoreFetch();
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("tries plain SSH after a refusal when an identity is given", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-platform-box-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, []);
		try {
			api.setCompose(`services:
  dev-box:
    image: ${DEV_BOX_IMAGE}
    restart: unless-stopped
    privileged: true
    pid: host
    network_mode: host
    uts: host
    environment:
      SSH_USER_CA_KEYS: ${api.platformCa.split(" ").slice(0, 2).join(" ")}
      SSH_PROXY_PROTOCOL: "true"
    volumes:
      - /:/host:rslave
      - /var/run/docker.sock:/var/run/docker.sock
      - /var/run/dstack.sock:/var/run/dstack.sock
      - /dev/pts:/dev/pts
      - ssh-host-keys:/etc/ssh/host-keys
      - home:/root
`);
			api.rejectKey(api.publicKey);
			using _warning = spyOn(logger, "warn").mockImplementation(() => {});
			const result = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ "--": ["-i", api.userKey] }),
				result.context,
			);
			expect(code).toBe(0);
			expect(result.readOutput()).not.toContain("CertificateFile=");
		} finally {
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test.each([
		["${MY_CA}", false],
		["$MY_CA", true],
	])(
		"uses the certificate when the CA is the variable %s",
		async (variable, certificate) => {
			const directory = fs.mkdtempSync(
				path.join(os.tmpdir(), "phala-ssh-variable-ca-"),
			);
			const previous = process.env.PHALA_CLOUD_DIR;
			process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
			const api = createApiFixture(directory, [3_600_000]);
			try {
				api.setCompose(
					CERTIFICATE_MODE_COMPOSE.replace("ssh-ed25519 AAAA", variable),
				);
				const result = makeContext(directory);
				const code = await sshCommand.run(
					sshInput({ certificate, "--": ["-i", api.userKey] }),
					result.context,
				);
				if (code !== 0) throw new Error(result.readErrors());
				expect(result.readOutput()).toContain("CertificateFile=");
			} finally {
				api.restoreFetch();
				if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
				else process.env.PHALA_CLOUD_DIR = previous;
				fs.rmSync(directory, { recursive: true, force: true });
			}
		},
	);

	test("refuses --certificate on a box with its own CA", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-own-ca-required-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		try {
			api.setCompose(ownCaCompose);
			const result = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ certificate: true, "--": ["-i", api.userKey] }),
				result.context,
			);
			expect(code).toBe(1);
			expect(result.readErrors()).toContain(
				"does not trust the Phala Cloud SSH CA",
			);
		} finally {
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("tries the next default identity only after a key-specific 403", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-default-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		const first = path.join(directory, "id_rsa");
		using _defaults = spyOn(sshUtils, "findDefaultSshKeys").mockReturnValue([
			first,
			api.userKey,
		]);
		try {
			runSshKeygen(
				["-q", "-t", "rsa", "-b", "2048", "-N", "", "-f", first],
				directory,
			);
			const unauthorized = fs.readFileSync(`${first}.pub`, "utf8").trim();
			api.rejectKey(unauthorized);
			const result = makeContext(directory);
			const code = await sshCommand.run(sshInput(), result.context);
			if (code !== 0) throw new Error(result.readErrors());
			expect(api.uploadedPublicKeys).toEqual([unauthorized, api.publicKey]);
			expect(result.readOutput()).toContain(`-i ${api.userKey}`);
			expect(result.readOutput()).toContain("CertificateFile=");
			expect(result.readOutput()).not.toContain(first);
		} finally {
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("explains certificate login after SSH reports a publickey failure", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-denied-"),
		);
		const previous = process.env.PATH;
		using info = spyOn(logger, "info").mockImplementation(() => {});
		try {
			fs.writeFileSync(
				path.join(directory, "ssh"),
				"#!/bin/sh\necho 'Permission denied (publickey)' >&2\nexit 255\n",
				{ mode: 0o700 },
			);
			process.env.PATH = `${directory}${path.delimiter}${previous}`;
			const result = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ gatewayDomain: "manual.gateway.test", dryRun: false }),
				result.context,
			);
			expect(code).toBe(255);
			expect(info).toHaveBeenCalledWith(
				expect.stringMatching(
					/ssh-keys show.*--certificate.*--gateway.*gateway_domain.*phala\.toml.*Older CLI versions/,
				),
			);
		} finally {
			if (previous === undefined) delete process.env.PATH;
			else process.env.PATH = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("connects twice with a single five-minute certificate", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-short-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [300_000]);
		const previousPath = process.env.PATH;
		try {
			const calls = path.join(directory, "ssh.calls");
			fs.writeFileSync(
				path.join(directory, "ssh"),
				'#!/bin/sh\nprintf "%s\\n" "$@" >> "$0.calls"\n',
				{ mode: 0o700 },
			);
			process.env.PATH = `${directory}${path.delimiter}${previousPath}`;
			const start = Date.now();
			using clock = spyOn(Date, "now").mockReturnValue(start);
			for (const elapsed of [0, 60_000]) {
				clock.mockReturnValue(start + elapsed);
				const result = makeContext(directory);
				const code = await sshCommand.run(
					sshInput({ dryRun: false, "--": ["-i", api.userKey] }),
					result.context,
				);
				if (code !== 0) throw new Error(result.readErrors());
				expect(api.getIssueCount()).toBe(1);
			}
			const args = fs.readFileSync(calls, "utf8").split("\n");
			const files = args.filter((arg) => arg.startsWith("CertificateFile="));
			expect(files).toHaveLength(2);
			expect(files[0]).toBe(files[1]);
			expect(
				args.filter((arg) => arg === `root@${"c".repeat(40)}-22.gateway.test`),
			).toHaveLength(2);
		} finally {
			if (previousPath === undefined) delete process.env.PATH;
			else process.env.PATH = previousPath;
			api.restoreFetch();
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("skips compose lookup for a clearly identified legacy dstack 0.5 dev OS", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-legacy-dev-os-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [], undefined, true);
		try {
			const result = makeContext(directory);
			const code = await sshCommand.run(sshInput(), result.context);
			expect(code).toBe(0);
			expect(result.readOutput()).toContain(`root@${APP_ID}-22.gateway.test`);
			expect(result.readOutput()).not.toContain("CertificateFile=");
			expect(api.getIssueCount()).toBe(0);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("rejects explicit certificate mode for a legacy dstack 0.5 dev OS", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-legacy-cert-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [], undefined, true);
		try {
			const result = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ certificate: true }),
				result.context,
			);
			expect(code).toBe(1);
			expect(result.readErrors()).toContain("legacy dev OS");
			expect(api.getIssueCount()).toBe(0);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("rejects missing or ambiguous required option values before issuing a certificate", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-missing-identity-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		try {
			const malformedArguments: Array<{
				args: string[];
				error: string;
			}> = [
				{ args: ["-i"], error: "-i requires a private-key path" },
				{ args: ["-vi"], error: "-i requires a private-key path" },
				{
					args: ["-o", "IdentityFile"],
					error: "IdentityFile requires a private-key path",
				},
				{ args: ["-o"], error: "-o requires a value" },
				{
					args: ["-o", "-i", api.userKey],
					error: "-o requires a value",
				},
				{
					args: ["-L", "-o", "IdentityFile", api.userKey],
					error: "-L requires a value",
				},
				{
					args: ["-F", "-i", api.userKey],
					error: "-F requires a value",
				},
			];
			for (const { args, error } of malformedArguments) {
				const result = makeContext(directory);
				const code = await sshCommand.run(
					sshInput({ certificate: true, "--": args }),
					result.context,
				);
				expect(code).toBe(1);
				expect(result.readErrors()).toContain(error);
			}
			expect(api.getIssueCount()).toBe(0);
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("recognizes IdentityFile in separate, attached, and quoted paths with spaces", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-identity-file-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = path.join(directory, "cloud");
		const api = createApiFixture(directory, [3_600_000]);
		const equalsIdentity = path.join(directory, "identity=work");
		const spacedIdentity = path.join(directory, "identity key=work");
		const clusteredIdentity = path.join(directory, "clustered-identity");
		runSshKeygen(
			["-q", "-t", "ed25519", "-N", "", "-f", clusteredIdentity],
			directory,
		);
		for (const identity of [equalsIdentity, spacedIdentity]) {
			fs.copyFileSync(api.userKey, identity);
			fs.copyFileSync(`${api.userKey}.pub`, `${identity}.pub`);
		}
		const clusteredPublicKey = fs
			.readFileSync(`${clusteredIdentity}.pub`, "utf8")
			.trim();
		try {
			const forms: Array<{ args: string[]; publicKey: string }> = [
				{ args: ["-i", api.userKey], publicKey: api.publicKey },
				{ args: [`-i${api.userKey}`], publicKey: api.publicKey },
				{ args: [`-vi${clusteredIdentity}`], publicKey: clusteredPublicKey },
				{ args: ["-vvi", clusteredIdentity], publicKey: clusteredPublicKey },
				{
					args: [`-voIdentityFile=${clusteredIdentity}`],
					publicKey: clusteredPublicKey,
				},
				{
					args: ["-o", `IdentityFile=${api.userKey}`],
					publicKey: api.publicKey,
				},
				{
					args: ["-o", `IdentityFile = ${api.userKey}`],
					publicKey: api.publicKey,
				},
				{ args: [`-oIdentityFile=${api.userKey}`], publicKey: api.publicKey },
				{
					args: ["-o", `IdentityFile ${api.userKey}`],
					publicKey: api.publicKey,
				},
				{
					args: ["-o", `IdentityFile ${equalsIdentity}`],
					publicKey: api.publicKey,
				},
				{
					args: ["-o", `IdentityFile="${spacedIdentity}"`],
					publicKey: api.publicKey,
				},
				{
					args: ["-o", `IdentityFile=${spacedIdentity.replace(" ", "\\ ")}`],
					publicKey: api.publicKey,
				},
				{
					args: ["-o", `IdentityFile=${directory}/"identity key=work"`],
					publicKey: api.publicKey,
				},
				{
					args: [`-OIdentityFile=${spacedIdentity}`, "-i", api.userKey],
					publicKey: api.publicKey,
				},
				{
					args: [
						"-o",
						`IdentityFile=${api.userKey}`,
						"-o",
						"StrictHostKeyChecking=no",
						"echo",
						"-i",
						"-o",
					],
					publicKey: api.publicKey,
				},
			];
			for (const [caseIndex, { args, publicKey }] of forms.entries()) {
				process.env.PHALA_CLOUD_DIR = path.join(
					directory,
					"cloud",
					`case-${caseIndex}`,
				);
				const uploadedBefore = api.uploadedPublicKeys.length;
				const result = makeContext(directory);
				const code = await sshCommand.run(
					sshInput({ certificate: true, "--": args }),
					result.context,
				);
				if (code !== 0)
					throw new Error(`${args.join(" ")}: ${result.readErrors()}`);
				expect(result.readErrors()).toBe("");
				expect(api.uploadedPublicKeys.slice(uploadedBefore)).toEqual([
					publicKey,
				]);
				if (args.includes("echo")) {
					expect(result.readOutput()).toContain("echo -i -o");
					expect(result.readOutput()).toContain("StrictHostKeyChecking=no");
				}
			}
		} finally {
			api.restoreFetch();
			if (previousCloudDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousCloudDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("quotes automatic CertificateFile paths for OpenSSH config parsing", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-certificate-path-"),
		);
		const previousCloudDir = process.env.PHALA_CLOUD_DIR;
		const cloudDirectory = path.join(directory, "cloud with spaces");
		process.env.PHALA_CLOUD_DIR = cloudDirectory;
		const api = createApiFixture(directory, [3_600_000]);
		try {
			const result = makeContext(directory);
			const code = await sshCommand.run(
				sshInput({ certificate: true, "--": ["-i", api.userKey] }),
				result.context,
			);
			expect(code).toBe(0);
			const certificateDirectory = path.join(
				cloudDirectory,
				"ssh-certificates",
			);
			const certificateFile = path.join(
				certificateDirectory,
				fs
					.readdirSync(certificateDirectory)
					.find((name) => name.endsWith("-cert.pub")) ??
					"missing-certificate.pub",
			);
			const option = sshCertificateFileOption(certificateFile);
			const sshConfig = spawnSync(
				"ssh",
				["-G", "-F", "/dev/null", "-o", option, "root@gateway.test"],
				{ encoding: "utf8" },
			);
			expect(sshConfig.status).toBe(0);
			expect(sshConfig.stdout).toContain(`certificatefile ${certificateFile}`);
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

	test("renews near expiry and safely updates its own exported file afterward", async () => {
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
			const nearExpiry = Date.now() + 240_000;
			using _clock = spyOn(Date, "now").mockReturnValue(nearExpiry);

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
