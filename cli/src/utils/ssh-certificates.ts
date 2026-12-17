import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CvmSshCertificateResponse } from "@phala/cloud";
import type { CliApiClient } from "@/src/lib/client";
import { sshKeyFingerprint } from "./ssh-utils";
import { getStateFilePath } from "./state";

const CERTIFICATE_RENEWAL_WINDOW_MS = 5 * 60 * 1000;
const CERTIFICATE_VALIDITY_MATCH_TOLERANCE_MS = 2_000;
const CERTIFICATE_CLOCK_SKEW_TOLERANCE_MS = 30_000;

export interface CachedSshCertificate extends CvmSshCertificateResponse {
	readonly public_key_fingerprint: string;
	readonly stable_cvm_id: string;
	readonly auth_scope: string;
}

function phalaCloudDir(): string {
	return path.dirname(getStateFilePath());
}

function certificateCacheDir(): string {
	return path.join(phalaCloudDir(), "ssh-certificates");
}

function ensurePrivateDirectory(directory: string): void {
	fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
	const stat = fs.lstatSync(directory);
	if (!stat.isDirectory() || stat.isSymbolicLink()) {
		throw new Error(
			`Refusing to use a non-directory certificate cache: ${directory}`,
		);
	}
	if (process.getuid && stat.uid !== process.getuid()) {
		throw new Error(
			`Refusing to use a certificate cache not owned by this user: ${directory}`,
		);
	}
	fs.chmodSync(directory, 0o700);
}

function atomicWritePrivateFile(filePath: string, content: string): void {
	const directory = path.dirname(filePath);
	ensurePrivateDirectory(directory);
	const temporaryPath = path.join(
		directory,
		`.${path.basename(filePath)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
	);
	try {
		fs.writeFileSync(temporaryPath, content, {
			encoding: "utf8",
			mode: 0o600,
			flag: "wx",
		});
		fs.renameSync(temporaryPath, filePath);
		fs.chmodSync(filePath, 0o600);
	} finally {
		if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
	}
}

export function resolveSshIdentityPath(identityPath: string): string {
	if (identityPath === "~") return os.homedir();
	if (identityPath.startsWith("~/")) {
		return path.join(os.homedir(), identityPath.slice(2));
	}
	return path.resolve(identityPath);
}

/** Derive a validated public key from a private key without reading it into output. */
export function getSshPublicKey(privateKeyPath: string): string {
	const resolvedPath = resolveSshIdentityPath(privateKeyPath);
	const result = spawnSync("ssh-keygen", ["-y", "-f", resolvedPath], {
		encoding: "utf8",
		stdio: ["inherit", "pipe", "inherit"],
	});
	if (result.error || result.status !== 0) {
		throw new Error(
			`Cannot read a public key from SSH identity: ${resolvedPath}`,
		);
	}
	const publicKey = result.stdout.trim();
	if (!sshKeyFingerprint(publicKey)) {
		throw new Error(
			`SSH identity did not produce a valid public key: ${resolvedPath}`,
		);
	}
	return publicKey;
}

export function getCertificateCachePath(cacheKey: string): string {
	const name = createHash("sha256").update(cacheKey).digest("hex");
	return path.join(certificateCacheDir(), `${name}.json`);
}

export function getCertificateFilePath(
	cacheKey: string,
	certificate: string,
): string {
	const cacheName = createHash("sha256").update(cacheKey).digest("hex");
	const certificateName = createHash("sha256")
		.update(certificate.trim())
		.digest("hex");
	return path.join(
		certificateCacheDir(),
		`${cacheName}-${certificateName}-cert.pub`,
	);
}

export function loadCachedSshCertificate(
	cacheKey: string,
): CachedSshCertificate | undefined {
	const filePath = getCertificateCachePath(cacheKey);
	try {
		const stat = fs.lstatSync(filePath);
		if (!stat.isFile() || stat.isSymbolicLink()) return undefined;
		if (process.getuid && stat.uid !== process.getuid()) return undefined;
		fs.chmodSync(filePath, 0o600);
		const value: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
		if (!value || typeof value !== "object") return undefined;
		const cached = value as Partial<CachedSshCertificate>;
		if (
			typeof cached.certificate !== "string" ||
			typeof cached.expires_at !== "string" ||
			typeof cached.app_id !== "string" ||
			!/^[0-9a-f]{40}$/.test(cached.app_id) ||
			typeof cached.principal !== "string" ||
			!/^[0-9a-fA-F]{40}$/.test(cached.principal) ||
			(cached.principal_type !== "app_id" &&
				cached.principal_type !== "instance_id") ||
			(cached.principal_type === "app_id" &&
				cached.principal.toLowerCase() !== cached.app_id) ||
			typeof cached.key_id !== "string" ||
			typeof cached.public_key_fingerprint !== "string" ||
			typeof cached.stable_cvm_id !== "string" ||
			typeof cached.auth_scope !== "string"
		) {
			return undefined;
		}
		if (
			!certificateMatchesResponse(cached.certificate, {
				principal: cached.principal,
				expires_at: cached.expires_at,
			})
		) {
			return undefined;
		}
		return cached as CachedSshCertificate;
	} catch {
		return undefined;
	}
}

export function isSshCertificateUsable(
	certificate: CachedSshCertificate | undefined,
	expected: {
		readonly publicKeyFingerprint: string;
		readonly stableCvmId: string;
		readonly authScope: string;
		readonly now?: number;
	},
): certificate is CachedSshCertificate {
	const expiresAt = certificate
		? Date.parse(certificate.expires_at)
		: Number.NaN;
	return (
		certificate !== undefined &&
		certificate.public_key_fingerprint === expected.publicKeyFingerprint &&
		certificate.stable_cvm_id === expected.stableCvmId &&
		certificate.auth_scope === expected.authScope &&
		Number.isFinite(expiresAt) &&
		expiresAt > (expected.now ?? Date.now()) + CERTIFICATE_RENEWAL_WINDOW_MS
	);
}

export function storeCachedSshCertificate(
	cacheKey: string,
	certificate: CachedSshCertificate,
): void {
	atomicWritePrivateFile(
		getCertificateCachePath(cacheKey),
		`${JSON.stringify(certificate, null, 2)}\n`,
	);
}

export function certificateCacheKey(parts: {
	readonly apiBaseUrl: string;
	readonly workspace: string;
	readonly credentialFingerprint: string;
	readonly stableCvmId: string;
	readonly issuanceAppId: string;
	readonly publicKeyFingerprint: string;
}): string {
	return JSON.stringify(parts);
}

export function fingerprintCredential(credential: string): string {
	return createHash("sha256").update(credential).digest("hex");
}

function certificateExportPath(cacheKey: string, outputPath: string): string {
	const name = createHash("sha256")
		.update(JSON.stringify({ cacheKey, outputPath: path.resolve(outputPath) }))
		.digest("hex");
	return path.join(certificateCacheDir(), "exports", `${name}.json`);
}

export function sshCertificateFileFingerprint(contents: string): string {
	return createHash("sha256").update(contents).digest("hex");
}

export function certificateExportFingerprint(certificate: string): string {
	return sshCertificateFileFingerprint(`${certificate.trim()}\n`);
}

export function loadSshCertificateExportFingerprints(
	cacheKey: string,
	outputPath: string,
): string[] {
	try {
		const value: unknown = JSON.parse(
			fs.readFileSync(certificateExportPath(cacheKey, outputPath), "utf8"),
		);
		if (!value || typeof value !== "object" || !("fingerprints" in value)) {
			return [];
		}
		const fingerprints = (value as { fingerprints?: unknown }).fingerprints;
		return Array.isArray(fingerprints) &&
			fingerprints.every(
				(fingerprint) =>
					typeof fingerprint === "string" && /^[0-9a-f]{64}$/.test(fingerprint),
			)
			? fingerprints
			: [];
	} catch {
		return [];
	}
}

export function storeSshCertificateExportFingerprints(
	cacheKey: string,
	outputPath: string,
	fingerprints: readonly string[],
): void {
	atomicWritePrivateFile(
		certificateExportPath(cacheKey, outputPath),
		`${JSON.stringify({ fingerprints: [...new Set(fingerprints)] }, null, 2)}\n`,
	);
}

export async function getOrIssueCvmSshCertificate(options: {
	readonly client: CliApiClient;
	readonly cvmId: string;
	readonly stableCvmId: string;
	readonly issuanceAppId: string;
	readonly publicKey: string;
	readonly apiBaseUrl: string;
	readonly workspace: string;
	readonly credential: string;
	readonly currentInstanceId?: string;
}): Promise<{
	certificate: CachedSshCertificate;
	cacheKey: string;
	certificateFile: string;
}> {
	const publicKeyFingerprint = sshKeyFingerprint(options.publicKey);
	if (!publicKeyFingerprint) throw new Error("Invalid SSH public key.");
	const authScope = fingerprintCredential(
		JSON.stringify({
			apiBaseUrl: options.apiBaseUrl.replace(/\/+$/, ""),
			workspace: options.workspace,
			credential: fingerprintCredential(options.credential),
		}),
	);
	const cacheKey = certificateCacheKey({
		apiBaseUrl: options.apiBaseUrl.replace(/\/+$/, ""),
		workspace: options.workspace,
		credentialFingerprint: fingerprintCredential(options.credential),
		stableCvmId: options.stableCvmId,
		issuanceAppId: options.issuanceAppId,
		publicKeyFingerprint,
	});
	const current = loadCachedSshCertificate(cacheKey);
	const expected = {
		publicKeyFingerprint,
		stableCvmId: options.stableCvmId,
		authScope,
	};
	const currentMatchesRequest =
		current !== undefined &&
		current.app_id === options.issuanceAppId &&
		current.public_key_fingerprint === publicKeyFingerprint &&
		current.stable_cvm_id === options.stableCvmId &&
		current.auth_scope === authScope &&
		!(
			options.currentInstanceId &&
			/^[0-9a-f]{40}$/i.test(options.currentInstanceId) &&
			current.principal_type === "instance_id" &&
			current.principal.toLowerCase() !==
				options.currentInstanceId.toLowerCase()
		) &&
		certificateMatchesPublicKey(current.certificate, options.publicKey);
	if (currentMatchesRequest && isSshCertificateUsable(current, expected)) {
		const certificateFile = getCertificateFilePath(
			cacheKey,
			current.certificate,
		);
		writeSshCertificateFile(certificateFile, current.certificate, [
			certificateExportFingerprint(current.certificate),
		]);
		return { certificate: current, cacheKey, certificateFile };
	}

	const response = await options.client.issueCvmSshCertificate({
		id: options.cvmId,
		public_key: options.publicKey,
	});
	if (
		!/^[0-9a-f]{40}$/.test(response.app_id) ||
		response.app_id !== options.issuanceAppId
	) {
		throw new Error("The API returned a certificate for a different CVM.");
	}
	if (
		!/^[0-9a-fA-F]{40}$/.test(response.principal) ||
		(response.principal_type === "app_id" &&
			response.principal.toLowerCase() !== response.app_id)
	) {
		throw new Error("The API returned an invalid SSH certificate principal.");
	}
	if (!certificateMatchesPublicKey(response.certificate, options.publicKey)) {
		throw new Error("The API returned a certificate for a different SSH key.");
	}
	if (!certificateMatchesResponse(response.certificate, response)) {
		throw new Error(
			"The API returned an SSH certificate whose principal or validity does not match its response.",
		);
	}
	const issued: CachedSshCertificate = {
		...response,
		public_key_fingerprint: publicKeyFingerprint,
		stable_cvm_id: options.stableCvmId,
		auth_scope: authScope,
	};
	const certificateFile = getCertificateFilePath(cacheKey, issued.certificate);
	writeSshCertificateFile(certificateFile, issued.certificate, [
		certificateExportFingerprint(issued.certificate),
	]);
	storeCachedSshCertificate(cacheKey, issued);
	return { certificate: issued, cacheKey, certificateFile };
}

interface ParsedSshCertificate {
	readonly publicKeyFingerprint: string;
	readonly principals: readonly string[];
	readonly validAfter: number;
	readonly validBefore: number;
}

function parseSshCertificate(
	certificate: string,
): ParsedSshCertificate | undefined {
	const directory = fs.mkdtempSync(
		path.join(os.tmpdir(), "phala-ssh-cert-check-"),
	);
	const certPath = path.join(directory, "certificate.pub");
	try {
		fs.writeFileSync(certPath, `${certificate.trim()}\n`, { mode: 0o600 });
		const result = spawnSync("ssh-keygen", ["-L", "-f", certPath], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
			env: { ...process.env, TZ: "UTC" },
		});
		if (
			result.error ||
			result.status !== 0 ||
			!result.stdout.includes(" user certificate")
		) {
			return undefined;
		}
		const publicKeyFingerprint = result.stdout.match(
			/Public key:.*\b(SHA256:[A-Za-z0-9+/]+)\b/m,
		)?.[1];
		const validMatch = result.stdout.match(
			/^\s*Valid:\s+from\s+(\S+)\s+to\s+(\S+)\s*$/m,
		);
		if (!publicKeyFingerprint || !validMatch) return undefined;
		const parseUtcTime = (value: string): number => {
			if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) {
				return Number.NaN;
			}
			return Date.parse(`${value}Z`);
		};
		const validAfter = parseUtcTime(validMatch[1]);
		const validBefore = parseUtcTime(validMatch[2]);
		if (!Number.isFinite(validAfter) || !Number.isFinite(validBefore)) {
			return undefined;
		}
		const lines = result.stdout.split(/\r?\n/);
		const principalHeader = lines.findIndex((line) =>
			/^\s*Principals:\s*/.test(line),
		);
		if (principalHeader < 0) return undefined;
		const principals: string[] = [];
		const inlinePrincipal = lines[principalHeader]
			.slice(lines[principalHeader].indexOf(":") + 1)
			.trim();
		if (inlinePrincipal) principals.push(inlinePrincipal);
		for (let index = principalHeader + 1; index < lines.length; index += 1) {
			const line = lines[index];
			if (/^\s*(Critical Options|Extensions|.*):\s*/.test(line)) break;
			const principal = line.trim();
			if (principal) principals.push(principal);
		}
		return { publicKeyFingerprint, principals, validAfter, validBefore };
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
}

function certificateMatchesResponse(
	certificate: string,
	response: Pick<CvmSshCertificateResponse, "principal" | "expires_at">,
	now = Date.now(),
): boolean {
	const parsed = parseSshCertificate(certificate);
	const expiresAt = Date.parse(response.expires_at);
	return (
		parsed !== undefined &&
		parsed.principals.length === 1 &&
		parsed.principals[0] === response.principal &&
		Number.isFinite(expiresAt) &&
		Math.abs(parsed.validBefore - expiresAt) <=
			CERTIFICATE_VALIDITY_MATCH_TOLERANCE_MS &&
		parsed.validBefore > now &&
		parsed.validAfter <= now + CERTIFICATE_CLOCK_SKEW_TOLERANCE_MS
	);
}

/** Confirm that an OpenSSH user certificate belongs to a given public key. */
export function certificateMatchesPublicKey(
	certificate: string,
	publicKey: string,
): boolean {
	const publicKeyFingerprint = sshKeyFingerprint(publicKey);
	if (!publicKeyFingerprint) return false;
	return (
		parseSshCertificate(certificate)?.publicKeyFingerprint ===
		publicKeyFingerprint
	);
}

export function writeSshCertificateFile(
	filePath: string,
	certificate: string,
	previousFingerprints: readonly string[] = [],
): void {
	const resolvedPath = resolveSshIdentityPath(filePath);
	const content = `${certificate.trim()}\n`;
	// The destination may not exist yet. Validate the new certificate through a
	// temporary file before creating or replacing the requested path.
	const directory = path.dirname(resolvedPath);
	fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
	const temporaryPath = path.join(
		directory,
		`.${path.basename(resolvedPath)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
	);
	try {
		fs.writeFileSync(temporaryPath, content, {
			encoding: "utf8",
			mode: 0o600,
			flag: "wx",
		});
		const generated = spawnSync("ssh-keygen", ["-L", "-f", temporaryPath], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		if (
			generated.error ||
			generated.status !== 0 ||
			!generated.stdout.includes(" user certificate") ||
			!content.split(/\s+/, 1)[0]?.includes("-cert-v01@openssh.com")
		) {
			throw new Error(
				"The API did not return a valid OpenSSH user certificate.",
			);
		}

		if (fs.existsSync(resolvedPath)) {
			const stat = fs.lstatSync(resolvedPath);
			if (!stat.isFile() || stat.isSymbolicLink()) {
				throw new Error(
					`Refusing to replace a non-regular certificate path: ${resolvedPath}`,
				);
			}
			if (process.getuid && stat.uid !== process.getuid()) {
				throw new Error(
					`Refusing to replace a certificate not owned by this user: ${resolvedPath}`,
				);
			}
			const currentFingerprint = sshCertificateFileFingerprint(
				fs.readFileSync(resolvedPath, "utf8"),
			);
			if (!previousFingerprints.includes(currentFingerprint)) {
				throw new Error(
					`Refusing to overwrite an unrelated file: ${resolvedPath}`,
				);
			}
			fs.renameSync(temporaryPath, resolvedPath);
		} else {
			fs.linkSync(temporaryPath, resolvedPath);
			fs.unlinkSync(temporaryPath);
		}
		fs.chmodSync(resolvedPath, 0o600);
	} finally {
		if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
	}
}
