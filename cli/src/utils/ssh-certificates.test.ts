import { describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	certificateCacheKey,
	certificateExportFingerprint,
	certificateMatchesPublicKey,
	getCertificateCachePath,
	getCertificateFilePath,
	getOrIssueCvmSshCertificate,
	getSshPublicKey,
	hasSshCertificateExportReceipt,
	isSshCertificateUsable,
	loadCachedSshCertificate,
	resolveCertificateAccount,
	sshCertificateFileOption,
	storeSshCertificateExportReceipt,
	writeSshCertificateFile,
} from "./ssh-certificates";

function sshKeygen(args: string[], cwd: string): string {
	const result = spawnSync("ssh-keygen", args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, TZ: "UTC" },
	});
	if (result.error || result.status !== 0) {
		throw new Error(
			result.stderr || result.error?.message || "ssh-keygen failed",
		);
	}
	return result.stdout;
}

function createSignedCertificate(
	directory: string,
	keyName: string,
	id: string,
	principal = "a".repeat(40),
	validity = "+1h",
): string {
	const privateKey = path.join(directory, keyName);
	if (!fs.existsSync(privateKey)) {
		sshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", privateKey], directory);
	}
	const caKey = path.join(directory, "test-ca");
	if (!fs.existsSync(caKey)) {
		sshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", caKey], directory);
	}
	sshKeygen(
		[
			"-q",
			"-s",
			caKey,
			"-I",
			id,
			"-n",
			principal,
			"-V",
			validity,
			`${privateKey}.pub`,
		],
		directory,
	);
	return fs.readFileSync(`${privateKey}-cert.pub`, "utf8").trim();
}

function certificateExpiresAt(certificate: string, directory: string): string {
	const certPath = path.join(directory, `expiry-${Math.random()}.pub`);
	try {
		fs.writeFileSync(certPath, `${certificate}\n`);
		const details = sshKeygen(["-L", "-f", certPath], directory);
		const match = details.match(/^\s*Valid:\s+from\s+\S+\s+to\s+(\S+)\s*$/m);
		if (!match) throw new Error("Unable to read certificate validity");
		return new Date(`${match[1]}Z`).toISOString();
	} finally {
		fs.rmSync(certPath, { force: true });
	}
}

describe("SSH certificate files and cache invariants", () => {
	test("uses a protected identity's public companion and rejects malformed or multiple keys", () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), "phala-ssh-pub-"));
		try {
			const identity = path.join(directory, "identity");
			sshKeygen(
				["-q", "-t", "ed25519", "-N", "test-only", "-f", identity],
				directory,
			);
			const publicKey = fs.readFileSync(`${identity}.pub`, "utf8").trim();
			// No private key is available to ssh-keygen -y, just as with an agent.
			fs.renameSync(identity, path.join(directory, "protected"));
			expect(getSshPublicKey(identity)).toBe(publicKey);

			fs.unlinkSync(`${identity}.pub`);
			sshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", identity], directory);
			const expected = fs.readFileSync(`${identity}.pub`, "utf8").trim();
			for (const invalid of [
				`${publicKey}\n${expected}`,
				"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5",
			]) {
				fs.writeFileSync(`${identity}.pub`, invalid);
				expect(getSshPublicKey(identity)).toBe(expected);
			}
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("prunes only expired owned cache files and receipts across credentials", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-prune-"),
		);
		const previous = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const app = "a".repeat(40);
			const expired = createSignedCertificate(
				directory,
				"user",
				"old",
				app,
				"-2h:-1h",
			);
			const valid = createSignedCertificate(directory, "user", "current");
			const oldExpiry = certificateExpiresAt(expired, directory);
			const oldCache = getCertificateCachePath("previous-credential");
			const oldFile = getCertificateFilePath("previous-credential", expired);
			const cache = path.dirname(oldCache);
			fs.mkdirSync(cache, { mode: 0o700 });
			const stale = JSON.stringify({
				certificate: expired,
				expires_at: oldExpiry,
			});
			fs.writeFileSync(oldCache, stale);
			fs.writeFileSync(oldFile, `${expired}\n`);
			const retired = getCertificateFilePath("renewed-credential", expired);
			fs.writeFileSync(retired, `${expired}\n`);
			const unrelated = path.join(directory, "not-cache.json");
			fs.writeFileSync(unrelated, stale);
			const symlink = getCertificateCachePath("symlink");
			fs.symlinkSync(unrelated, symlink);
			const output = path.join(directory, "export-cert.pub");
			const oldFingerprint = certificateExportFingerprint(expired);
			const currentFingerprint = certificateExportFingerprint(valid);
			storeSshCertificateExportReceipt(
				"previous-credential",
				output,
				oldFingerprint,
				oldExpiry,
			);
			const expiresAt = certificateExpiresAt(valid, directory);
			storeSshCertificateExportReceipt(
				"previous-credential",
				output,
				currentFingerprint,
				expiresAt,
			);

			const client = {
				issueCvmSshCertificate: async () => ({
					certificate: valid,
					expires_at: expiresAt,
					app_id: app,
					principal: app,
					principal_type: "app_id",
					key_id: "test-ca",
				}),
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const issued = await getOrIssueCvmSshCertificate({
				client,
				cvmId: "app_test",
				stableCvmId: "vm-test",
				issuanceAppId: app,
				publicKey: getSshPublicKey(path.join(directory, "user")),
				apiBaseUrl: "https://api.example.test",
				workspace: "test",
				account: "rotated",
			});
			for (const file of [oldCache, oldFile, retired])
				expect(fs.existsSync(file)).toBe(false);
			expect(fs.lstatSync(symlink).isSymbolicLink()).toBe(true);
			expect(fs.readFileSync(unrelated, "utf8")).toBe(stale);
			expect(
				hasSshCertificateExportReceipt(
					"previous-credential",
					output,
					oldFingerprint,
				),
			).toBe(false);
			expect(
				hasSshCertificateExportReceipt(
					"previous-credential",
					output,
					currentFingerprint,
				),
			).toBe(true);
			expect(fs.existsSync(issued.certificateFile)).toBe(true);
		} finally {
			if (previous === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previous;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("derives only a validated public key from a real local private key", () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), "phala-ssh-key-"));
		try {
			const privateKey = path.join(directory, "identity");
			sshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", privateKey], directory);
			const publicKey = getSshPublicKey(privateKey);
			expect(publicKey.startsWith("ssh-ed25519 ")).toBe(true);
			expect(publicKey).not.toContain("PRIVATE KEY");
			expect(fs.readFileSync(privateKey, "utf8")).toContain("PRIVATE KEY");
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("writes a valid generated OpenSSH certificate privately and only renews its own file", () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), "phala-ssh-cert-"));
		try {
			const certPath = path.join(directory, "written-cert.pub");
			const first = createSignedCertificate(directory, "identity", "first");
			const publicKey = getSshPublicKey(path.join(directory, "identity"));
			const otherKey = path.join(directory, "other-identity");
			sshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", otherKey], directory);
			expect(certificateMatchesPublicKey(first, publicKey)).toBe(true);
			expect(
				certificateMatchesPublicKey(first, getSshPublicKey(otherKey)),
			).toBe(false);
			writeSshCertificateFile(certPath, first);
			expect(fs.readFileSync(certPath, "utf8")).toBe(`${first}\n`);
			expect(fs.statSync(certPath).mode & 0o777).toBe(0o600);

			const second = createSignedCertificate(directory, "identity", "second");
			expect(certificateMatchesPublicKey(second, publicKey)).toBe(true);
			expect(() => writeSshCertificateFile(certPath, second)).toThrow(
				/overwrite an unrelated file/,
			);
			writeSshCertificateFile(certPath, second, [
				certificateExportFingerprint(first),
			]);
			expect(fs.readFileSync(certPath, "utf8")).toBe(`${second}\n`);
			let receiptWrites = 0;
			expect(() =>
				writeSshCertificateFile(certPath, first, {
					hasReceipt: () => false,
					storeReceipt: () => {
						receiptWrites += 1;
					},
				}),
			).toThrow(/unrelated file/);
			expect(receiptWrites).toBe(0);
			expect(fs.readFileSync(certPath, "utf8")).toBe(`${second}\n`);
			expect(() =>
				writeSshCertificateFile(certPath, first, {
					hasReceipt: (fingerprint) =>
						fingerprint === certificateExportFingerprint(second),
					storeReceipt: () => {
						throw new Error("simulated publication interruption");
					},
				}),
			).toThrow("simulated publication interruption");
			expect(fs.readFileSync(certPath, "utf8")).toBe(`${second}\n`);
			expect(fs.statSync(certPath).mode & 0o777).toBe(0o600);
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("formats CertificateFile paths for OpenSSH, including spaces", () => {
		const plainPath = "/tmp/identity-cert.pub";
		expect(sshCertificateFileOption(plainPath)).toBe(
			`CertificateFile=${plainPath}`,
		);
		for (const specialPath of [
			"/tmp/identity cert.pub",
			"/tmp/Alice's-key-cert.pub",
		]) {
			const result = spawnSync(
				"ssh",
				[
					"-G",
					"-F",
					"/dev/null",
					"-o",
					sshCertificateFileOption(specialPath),
					"example.test",
				],
				{ encoding: "utf8" },
			);
			expect(result.error).toBeUndefined();
			expect(result.status).toBe(0);
			expect(result.stdout).toContain(`certificatefile ${specialPath}\n`);
		}
	});

	test("rejects a non-certificate public key and unrelated existing file", () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-invalid-cert-"),
		);
		try {
			const identity = path.join(directory, "identity");
			sshKeygen(["-q", "-t", "ed25519", "-N", "", "-f", identity], directory);
			const destination = path.join(directory, "identity-cert.pub");
			fs.writeFileSync(destination, "keep this file\n");
			expect(() =>
				writeSshCertificateFile(
					destination,
					fs.readFileSync(`${identity}.pub`, "utf8"),
				),
			).toThrow(/valid OpenSSH user certificate/);
			expect(fs.readFileSync(destination, "utf8")).toBe("keep this file\n");
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("caches a validated certificate without storing the API credential", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-cache-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const certDirectory = path.join(directory, "test-certs");
			fs.mkdirSync(certDirectory);
			const certificate = createSignedCertificate(
				certDirectory,
				"identity",
				"cache-test",
			);
			const publicKey = getSshPublicKey(path.join(certDirectory, "identity"));
			const response = {
				certificate,
				expires_at: certificateExpiresAt(certificate, certDirectory),
				app_id: "a".repeat(40),
				principal: "a".repeat(40),
				principal_type: "instance_id" as const,
				key_id: "test-ca-1",
			};
			let issues = 0;
			const client = {
				issueCvmSshCertificate: async () => {
					issues += 1;
					return response;
				},
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const options = {
				client,
				cvmId: "app_test",
				stableCvmId: "vm-test",
				issuanceAppId: response.app_id,
				publicKey,
				apiBaseUrl: "https://api.example.test/",
				workspace: "workspace-test",
				account: "user-1",
			};
			const first = await getOrIssueCvmSshCertificate(options);
			const second = await getOrIssueCvmSshCertificate(options);
			expect(issues).toBe(1);
			expect([first.reused, second.reused]).toEqual([false, true]);
			expect(second.certificate.principal).toBe("a".repeat(40));
			expect(fs.statSync(first.certificateFile).mode & 0o777).toBe(0o600);
			const cachePath = getCertificateCachePath(first.cacheKey);
			const cache = fs.readFileSync(cachePath, "utf8");
			expect(cache).not.toContain("PRIVATE KEY");

			const ambiguousCertificate = createSignedCertificate(
				certDirectory,
				"identity",
				"cached-whitespace-principal",
				`${"a".repeat(40)}, `,
			);
			const cachedValue: unknown = JSON.parse(cache);
			if (!cachedValue || typeof cachedValue !== "object") {
				throw new Error("Expected a cached certificate object");
			}
			fs.writeFileSync(
				cachePath,
				JSON.stringify({
					...cachedValue,
					certificate: ambiguousCertificate,
				}),
				{ mode: 0o600 },
			);
			const recovered = await getOrIssueCvmSshCertificate(options);
			expect(issues).toBe(2);
			expect(recovered.certificate.certificate).toBe(certificate);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("keeps concurrent cold-cache certificates in distinct immutable files", async () => {
		const directory = fs.mkdtempSync(path.join(os.tmpdir(), "phala-ssh-race-"));
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const certificateA = createSignedCertificate(
				directory,
				"identity",
				"issue-a",
				"b".repeat(40),
			);
			const certificateB = createSignedCertificate(
				directory,
				"identity",
				"issue-b",
				"b".repeat(40),
			);
			const publicKey = getSshPublicKey(path.join(directory, "identity"));
			const responses = [certificateA, certificateB].map((certificate) => ({
				certificate,
				expires_at: certificateExpiresAt(certificate, directory),
				app_id: "a".repeat(40),
				principal: "b".repeat(40),
				principal_type: "instance_id" as const,
				key_id: "test-ca",
			}));
			let issues = 0;
			const client = {
				issueCvmSshCertificate: async () => responses[issues++],
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const options = {
				client,
				cvmId: "app_test",
				stableCvmId: "vm-race",
				issuanceAppId: "a".repeat(40),
				publicKey,
				apiBaseUrl: "https://api.example.test",
				workspace: "workspace-race",
				account: "race-token",
			};

			const results = await Promise.all([
				getOrIssueCvmSshCertificate(options),
				getOrIssueCvmSshCertificate(options),
			]);
			expect(issues).toBe(2);
			expect(results[0].certificateFile).not.toBe(results[1].certificateFile);
			for (const result of results) {
				expect(fs.readFileSync(result.certificateFile, "utf8").trim()).toBe(
					result.certificate.certificate,
				);
			}

			const subsequent = await getOrIssueCvmSshCertificate(options);
			expect(issues).toBe(2);
			expect(fs.readFileSync(subsequent.certificateFile, "utf8").trim()).toBe(
				subsequent.certificate.certificate,
			);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("reissues an instance certificate when the current 40-hex instance changes, but keeps app certificates", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-instance-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			sshKeygen(
				[
					"-q",
					"-t",
					"ed25519",
					"-N",
					"",
					"-f",
					path.join(directory, "identity"),
				],
				directory,
			);
			const publicKey = getSshPublicKey(path.join(directory, "identity"));
			const oldPrincipal = "b".repeat(40);
			const currentPrincipal = "c".repeat(40);
			const instanceResponses = [oldPrincipal, currentPrincipal].map(
				(principal, index) => {
					const certificate = createSignedCertificate(
						directory,
						"identity",
						`instance-${index}`,
						principal,
					);
					return {
						certificate,
						expires_at: certificateExpiresAt(certificate, directory),
						app_id: "a".repeat(40),
						principal,
						principal_type: "instance_id" as const,
						key_id: "test-ca",
					};
				},
			);
			let instanceIssues = 0;
			const instanceClient = {
				issueCvmSshCertificate: async () => instanceResponses[instanceIssues++],
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const instanceOptions = {
				client: instanceClient,
				cvmId: "app_test",
				stableCvmId: "vm-instance",
				issuanceAppId: "a".repeat(40),
				publicKey,
				apiBaseUrl: "https://api.example.test",
				workspace: "workspace-instance",
				account: "instance-token",
			};
			await getOrIssueCvmSshCertificate(instanceOptions);
			const reissued = await getOrIssueCvmSshCertificate({
				...instanceOptions,
				currentInstanceId: currentPrincipal,
			});
			expect(reissued.certificate.principal).toBe(currentPrincipal);
			expect(instanceIssues).toBe(2);

			const appCertificate = createSignedCertificate(
				directory,
				"identity",
				"app-principal",
				"a".repeat(40),
			);
			const appResponse = {
				certificate: appCertificate,
				expires_at: certificateExpiresAt(appCertificate, directory),
				app_id: "a".repeat(40),
				principal: "a".repeat(40),
				principal_type: "app_id" as const,
				key_id: "test-ca",
			};
			let appIssues = 0;
			const appClient = {
				issueCvmSshCertificate: async () => {
					appIssues += 1;
					return appResponse;
				},
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const appOptions = {
				...instanceOptions,
				client: appClient,
				workspace: "workspace-app-principal",
				account: "app-token",
				currentInstanceId: currentPrincipal,
			};
			await getOrIssueCvmSshCertificate(appOptions);
			await getOrIssueCvmSshCertificate(appOptions);
			expect(appIssues).toBe(1);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("rejects a real certificate containing a colon-bearing second principal", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-colon-principal-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const instanceId = "b".repeat(40);
			const certificate = createSignedCertificate(
				directory,
				"identity",
				"colon-principal",
				`${instanceId},team:ops`,
			);
			const principal = instanceId;
			const response = {
				certificate,
				expires_at: certificateExpiresAt(certificate, directory),
				app_id: "a".repeat(40),
				principal,
				principal_type: "instance_id" as const,
				key_id: "test-ca",
			};
			const client = {
				issueCvmSshCertificate: async () => response,
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const identity = path.join(directory, "identity");
			await expect(
				getOrIssueCvmSshCertificate({
					client,
					cvmId: "app_test",
					stableCvmId: "vm-colon-principal",
					issuanceAppId: response.app_id,
					publicKey: getSshPublicKey(identity),
					apiBaseUrl: "https://api.example.test",
					workspace: "workspace-colon-principal",
					account: "colon-principal-token",
				}),
			).rejects.toThrow(/principal or validity/);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("rejects issued certificates with wrong, multiple, or expired principals and mismatched expiry", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-validity-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			sshKeygen(
				[
					"-q",
					"-t",
					"ed25519",
					"-N",
					"",
					"-f",
					path.join(directory, "identity"),
				],
				directory,
			);
			const publicKey = getSshPublicKey(path.join(directory, "identity"));
			const invalidResponses = [
				{
					certificate: createSignedCertificate(
						directory,
						"identity",
						"wrong-principal",
						"b".repeat(40),
					),
					principal: "c".repeat(40),
					validity: undefined,
				},
				{
					certificate: createSignedCertificate(
						directory,
						"identity",
						"trailing-space-principal",
						`${"b".repeat(40)} `,
					),
					principal: "b".repeat(40),
					validity: undefined,
				},
				{
					certificate: createSignedCertificate(
						directory,
						"identity",
						"whitespace-only-second-principal",
						`${"b".repeat(40)}, `,
					),
					principal: "b".repeat(40),
					validity: undefined,
				},
				{
					certificate: createSignedCertificate(
						directory,
						"identity",
						"multiple-principals",
						`${"b".repeat(40)},${"c".repeat(40)}`,
					),
					principal: "b".repeat(40),
					validity: undefined,
				},
				{
					certificate: createSignedCertificate(
						directory,
						"identity",
						"expired",
						"b".repeat(40),
						"-2h:-1h",
					),
					principal: "b".repeat(40),
					validity: undefined,
				},
				{
					certificate: createSignedCertificate(
						directory,
						"identity",
						"expiry-mismatch",
						"b".repeat(40),
						"+10m",
					),
					principal: "b".repeat(40),
					validity: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
				},
			];
			for (const [index, invalid] of invalidResponses.entries()) {
				const response = {
					certificate: invalid.certificate,
					expires_at:
						invalid.validity ??
						certificateExpiresAt(invalid.certificate, directory),
					app_id: "a".repeat(40),
					principal: invalid.principal,
					principal_type: "instance_id" as const,
					key_id: "test-ca",
				};
				const client = {
					issueCvmSshCertificate: async () => response,
				} as unknown as Parameters<
					typeof getOrIssueCvmSshCertificate
				>[0]["client"];
				await expect(
					getOrIssueCvmSshCertificate({
						client,
						cvmId: "app_test",
						stableCvmId: `vm-invalid-${index}`,
						issuanceAppId: "a".repeat(40),
						publicKey,
						apiBaseUrl: "https://api.example.test",
						workspace: "workspace-validity",
						account: "validity-token",
					}),
				).rejects.toThrow(/principal or validity/);
			}
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("recovers cleanly when a renewal request fails", async () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-retry-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const certificate = createSignedCertificate(
				directory,
				"identity",
				"near-expiry",
				"b".repeat(40),
				"-1m:+4m",
			);
			const renewedCertificate = createSignedCertificate(
				directory,
				"identity",
				"renewed",
				"c".repeat(40),
			);
			const publicKey = getSshPublicKey(path.join(directory, "identity"));
			const oldResponse = {
				certificate,
				expires_at: certificateExpiresAt(certificate, directory),
				app_id: "a".repeat(40),
				principal: "b".repeat(40),
				principal_type: "instance_id" as const,
				key_id: "test-ca",
			};
			const newResponse = {
				...oldResponse,
				certificate: renewedCertificate,
				expires_at: certificateExpiresAt(renewedCertificate, directory),
				principal: "c".repeat(40),
			};
			let issues = 0;
			const client = {
				issueCvmSshCertificate: async () => {
					issues += 1;
					if (issues === 1) return oldResponse;
					if (issues === 2) throw new Error("temporary issuance failure");
					return newResponse;
				},
			} as unknown as Parameters<
				typeof getOrIssueCvmSshCertificate
			>[0]["client"];
			const options = {
				client,
				cvmId: "app_test",
				stableCvmId: "vm-retry",
				issuanceAppId: "a".repeat(40),
				publicKey,
				apiBaseUrl: "https://api.example.test",
				workspace: "workspace-retry",
				account: "retry-token",
			};
			const first = await getOrIssueCvmSshCertificate(options);
			const nearExpiry = Date.parse(oldResponse.expires_at) - 30_000;
			using _clock = spyOn(Date, "now").mockReturnValue(nearExpiry);
			await expect(getOrIssueCvmSshCertificate(options)).rejects.toThrow(
				"temporary issuance failure",
			);
			expect(fs.readFileSync(first.certificateFile, "utf8").trim()).toBe(
				certificate,
			);
			const retried = await getOrIssueCvmSshCertificate(options);
			expect(issues).toBe(3);
			expect(retried.certificate.principal).toBe("c".repeat(40));
			expect(fs.readFileSync(retried.certificateFile, "utf8").trim()).toBe(
				renewedCertificate,
			);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("rejects cached principals that are malformed or disagree with the app principal", () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-principal-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		const cacheKey = "principal-validation";
		const cachePath = getCertificateCachePath(cacheKey);
		const cached = {
			certificate: "ssh-ed25519-cert-v01@openssh.com AAAA",
			expires_at: "2026-01-01T00:10:00Z",
			app_id: "a".repeat(40),
			principal: "z".repeat(40),
			principal_type: "instance_id",
			key_id: "key-1",
			public_key_fingerprint: "SHA256:key",
			stable_cvm_id: "vm-1",
			auth_scope: "scope",
		};
		try {
			fs.mkdirSync(path.dirname(cachePath), { recursive: true });
			fs.writeFileSync(cachePath, JSON.stringify(cached), { mode: 0o600 });
			expect(loadCachedSshCertificate(cacheKey)).toBeUndefined();
			fs.writeFileSync(
				cachePath,
				JSON.stringify({
					...cached,
					expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
					principal: "b".repeat(40),
					principal_type: "instance_id",
				}),
			);
			expect(loadCachedSshCertificate(cacheKey)).toBeUndefined();
			fs.writeFileSync(
				cachePath,
				JSON.stringify({
					...cached,
					principal: "b".repeat(40),
					principal_type: "app_id",
				}),
			);
			expect(loadCachedSshCertificate(cacheKey)).toBeUndefined();
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("recovers after an interrupted export races with a completed renewal", () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-export-race-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const outputPath = path.join(directory, "identity-cert.pub");
			const cacheKey = "concurrent-export-cache";
			const certDirectory = path.join(directory, "keys");
			fs.mkdirSync(certDirectory);
			const certificateA = createSignedCertificate(
				certDirectory,
				"identity",
				"export-a",
			);
			const certificateB = createSignedCertificate(
				certDirectory,
				"identity",
				"export-b",
			);
			const certificateC = createSignedCertificate(
				certDirectory,
				"identity",
				"export-c",
			);
			const fingerprintA = certificateExportFingerprint(certificateA);
			const fingerprintB = certificateExportFingerprint(certificateB);
			const fingerprintC = certificateExportFingerprint(certificateC);

			// A has persisted its receipt, then pauses before publication.
			// A has persisted its receipt, then is interrupted before publication.
			storeSshCertificateExportReceipt(cacheKey, outputPath, fingerprintA);
			// B completes publication while A is paused.
			writeSshCertificateFile(outputPath, certificateB, {
				hasReceipt: (fingerprint) =>
					hasSshCertificateExportReceipt(cacheKey, outputPath, fingerprint),
				storeReceipt: (fingerprint) =>
					storeSshCertificateExportReceipt(cacheKey, outputPath, fingerprint),
			});
			storeSshCertificateExportReceipt(cacheKey, outputPath, fingerprintB);
			// The interrupted A attempt did not affect B's published bytes.
			expect(fs.readFileSync(outputPath, "utf8")).toBe(`${certificateB}\n`);

			// The next renewal recognizes B's exact receipt and can publish C.
			writeSshCertificateFile(outputPath, certificateC, {
				hasReceipt: (fingerprint) =>
					hasSshCertificateExportReceipt(cacheKey, outputPath, fingerprint),
				storeReceipt: (fingerprint) =>
					storeSshCertificateExportReceipt(cacheKey, outputPath, fingerprint),
			});
			expect(
				hasSshCertificateExportReceipt(cacheKey, outputPath, fingerprintC),
			).toBe(true);
			expect(fs.readFileSync(outputPath, "utf8")).toBe(`${certificateC}\n`);
			expect(fs.statSync(outputPath).mode & 0o777).toBe(0o600);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("keeps exported-file ownership separate from the automatic certificate cache", () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-export-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const outputPath = path.join(directory, "identity-cert.pub");
			const cacheKey = "certificate-cache-key";
			storeSshCertificateExportReceipt(cacheKey, outputPath, "a".repeat(64));
			storeSshCertificateExportReceipt(cacheKey, outputPath, "b".repeat(64));
			expect(
				hasSshCertificateExportReceipt(cacheKey, outputPath, "a".repeat(64)),
			).toBe(true);
			expect(
				hasSshCertificateExportReceipt(
					"different-cache",
					outputPath,
					"a".repeat(64),
				),
			).toBe(false);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("identifies the account from the current user, not the credential", async () => {
		const clientFor = (userId: string, workspaceId: string) =>
			({
				config: { version: "2026-01-21" },
				get: async () => ({
					user: {
						id: userId,
						username: "name",
						email: "user@example.test",
						role: "user",
						avatar: "",
						email_verified: true,
						totp_enabled: false,
						has_backup_codes: false,
						flag_has_password: false,
					},
					workspace: {
						id: workspaceId,
						name: "Workspace",
						slug: null,
						tier: "free",
						role: "owner",
					},
					credits: {
						balance: "0",
						granted_balance: "0",
						is_post_paid: false,
						outstanding_amount: null,
					},
				}),
			}) as unknown as Parameters<typeof resolveCertificateAccount>[0];
		const first = await resolveCertificateAccount(clientFor("user-1", "ws-1"));
		expect(await resolveCertificateAccount(clientFor("user-1", "ws-1"))).toBe(
			first,
		);
		expect(
			await resolveCertificateAccount(clientFor("user-2", "ws-1")),
		).not.toBe(first);
		expect(
			await resolveCertificateAccount(clientFor("user-1", "ws-2")),
		).not.toBe(first);
	});

	test("separates cache identities and renews certificates before expiry", () => {
		const base = {
			apiBaseUrl: "https://api.example.test",
			workspace: "workspace-a",
			account: "account-a",
			stableCvmId: "vm-1",
			issuanceAppId: "a".repeat(40),
			publicKeyFingerprint: "SHA256:key",
		};
		const cacheKey = certificateCacheKey(base);
		expect(certificateCacheKey({ ...base, workspace: "workspace-b" })).not.toBe(
			cacheKey,
		);
		expect(certificateCacheKey({ ...base, stableCvmId: "vm-2" })).not.toBe(
			cacheKey,
		);
		expect(
			certificateCacheKey({ ...base, issuanceAppId: "b".repeat(40) }),
		).not.toBe(cacheKey);
		expect(
			certificateCacheKey({ ...base, publicKeyFingerprint: "SHA256:other" }),
		).not.toBe(cacheKey);
		expect(certificateCacheKey({ ...base, account: "account-b" })).not.toBe(
			cacheKey,
		);
		expect(certificateCacheKey({ ...base })).toBe(cacheKey);
		expect(
			certificateCacheKey({
				...base,
				apiBaseUrl: "https://other-api.example.test",
			}),
		).not.toBe(cacheKey);
		const certificate = {
			certificate: "ssh-ed25519-cert-v01@openssh.com AAAA",
			expires_at: "2026-01-01T00:10:00Z",
			app_id: "a".repeat(40),
			principal: "a".repeat(40),
			principal_type: "app_id" as const,
			key_id: "key-1",
			public_key_fingerprint: "SHA256:key",
			stable_cvm_id: "vm-1",
			auth_scope: "scope",
		};
		expect(
			isSshCertificateUsable(certificate, {
				publicKeyFingerprint: "SHA256:key",
				stableCvmId: "vm-1",
				authScope: "scope",
				now: Date.parse("2026-01-01T00:04:00Z"),
			}),
		).toBe(true);
		expect(
			isSshCertificateUsable(certificate, {
				publicKeyFingerprint: "SHA256:key",
				stableCvmId: "vm-1",
				authScope: "scope",
				now: Date.parse("2026-01-01T00:04:59.999Z"),
			}),
		).toBe(true);
		expect(
			isSshCertificateUsable(certificate, {
				publicKeyFingerprint: "SHA256:key",
				stableCvmId: "vm-1",
				authScope: "scope",
				now: Date.parse("2026-01-01T00:05:00Z"),
			}),
		).toBe(false);
	});
});
