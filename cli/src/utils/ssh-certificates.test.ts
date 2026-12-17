import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	certificateCacheKey,
	certificateExportFingerprint,
	certificateMatchesPublicKey,
	getCertificateCachePath,
	getOrIssueCvmSshCertificate,
	loadCachedSshCertificate,
	fingerprintCredential,
	getSshPublicKey,
	isSshCertificateUsable,
	loadSshCertificateExportFingerprints,
	storeSshCertificateExportFingerprints,
	writeSshCertificateFile,
} from "./ssh-certificates";

function sshKeygen(args: string[], cwd: string): string {
	const result = spawnSync("ssh-keygen", args, { cwd, encoding: "utf8" });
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
			"a".repeat(40),
			"-V",
			"+1h",
			`${privateKey}.pub`,
		],
		directory,
	);
	return fs.readFileSync(`${privateKey}-cert.pub`, "utf8").trim();
}

describe("SSH certificate files and cache invariants", () => {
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
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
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
				expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
				app_id: "a".repeat(40),
				principal: "b".repeat(40),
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
				credential: "private-api-token-value",
			};
			const first = await getOrIssueCvmSshCertificate(options);
			const second = await getOrIssueCvmSshCertificate(options);
			expect(issues).toBe(1);
			expect(second.certificate.principal).toBe("b".repeat(40));
			expect(fs.statSync(first.certificateFile).mode & 0o777).toBe(0o600);
			const cache = fs.readFileSync(
				getCertificateCachePath(first.cacheKey),
				"utf8",
			);
			expect(cache).not.toContain("private-api-token-value");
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

	test("keeps exported-file ownership separate from the automatic certificate cache", () => {
		const directory = fs.mkdtempSync(
			path.join(os.tmpdir(), "phala-ssh-export-"),
		);
		const previousDir = process.env.PHALA_CLOUD_DIR;
		process.env.PHALA_CLOUD_DIR = directory;
		try {
			const outputPath = path.join(directory, "identity-cert.pub");
			const cacheKey = "certificate-cache-key";
			storeSshCertificateExportFingerprints(cacheKey, outputPath, [
				"a".repeat(64),
			]);
			storeSshCertificateExportFingerprints(cacheKey, outputPath, [
				"a".repeat(64),
				"b".repeat(64),
			]);
			expect(
				loadSshCertificateExportFingerprints(cacheKey, outputPath),
			).toEqual(["a".repeat(64), "b".repeat(64)]);
		} finally {
			if (previousDir === undefined) delete process.env.PHALA_CLOUD_DIR;
			else process.env.PHALA_CLOUD_DIR = previousDir;
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	test("separates cache identities and renews certificates before expiry", () => {
		const base = {
			apiBaseUrl: "https://api.example.test",
			workspace: "workspace-a",
			credentialFingerprint: fingerprintCredential("token-a"),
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
		expect(fingerprintCredential("token-a")).not.toBe(
			fingerprintCredential("token-b"),
		);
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
