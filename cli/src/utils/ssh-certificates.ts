import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type CvmSshCertificateResponse,
	safeGetCurrentUser,
} from "@phala/cloud";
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
	readonly received_at_ms?: number;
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

/** Prefer a single OpenSSH public key so only ssh needs to unlock the identity. */
export function getSshPublicKey(privateKeyPath: string): string {
	const resolvedPath = resolveSshIdentityPath(privateKeyPath);
	try {
		const line = fs.readFileSync(`${resolvedPath}.pub`, "utf8").trim();
		if (
			!/[\r\n\0]/.test(line) &&
			!line.split(/\s+/, 1)[0].endsWith("-cert-v01@openssh.com") &&
			sshKeyFingerprint(line)
		) {
			const check = spawnSync("ssh-keygen", ["-l", "-f", "-"], {
				input: `${line}\n`,
				stdio: ["pipe", "ignore", "ignore"],
			});
			if (check.status === 0) return line;
		}
	} catch {
		// Missing or unreadable companion file: derive the public key below.
	}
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

function ownedPath(file: string, directory = false): fs.Stats | undefined {
	const stat = fs.lstatSync(file, { throwIfNoEntry: false });
	if (
		!stat ||
		stat.isSymbolicLink() ||
		(process.getuid && stat.uid !== process.getuid()) ||
		(directory ? !stat.isDirectory() : !stat.isFile())
	)
		return undefined;
	return stat;
}

function cacheEntries(directory: string): string[] {
	try {
		return ownedPath(directory, true) ? fs.readdirSync(directory) : [];
	} catch {
		return [];
	}
}

function pruneFile(file: string, expired: (contents: string) => boolean): void {
	try {
		const before = ownedPath(file);
		if (!before || !expired(fs.readFileSync(file, "utf8"))) return;
		// A concurrent renewal may have atomically replaced the cache pointer.
		const after = ownedPath(file);
		if (after && after.dev === before.dev && after.ino === before.ino) {
			fs.unlinkSync(file);
		}
	} catch {
		// Cache housekeeping must not prevent a connection.
	}
}

function expiredRecord(contents: string, now: number): boolean {
	const value: unknown = JSON.parse(contents);
	return (
		typeof value === "object" &&
		value !== null &&
		"expires_at" in value &&
		typeof value.expires_at === "string" &&
		Date.parse(value.expires_at) <= now
	);
}

/** Only inspect CLI-owned names. Never follow a cache symlink or delete an export. */
function pruneExpiredCertificates(now: number): void {
	const directory = certificateCacheDir();
	const entries = cacheEntries(directory);
	const expiredFingerprints = new Set<string>();
	for (const name of entries) {
		const file = path.join(directory, name);
		if (/^[a-f0-9]{64}\.json$/.test(name)) {
			pruneFile(file, (contents) => expiredRecord(contents, now));
		} else if (/^[a-f0-9]{64}-[a-f0-9]{64}-cert\.pub$/.test(name)) {
			pruneFile(file, (contents) => {
				const parsed = parseSshCertificate(contents);
				if (!parsed || parsed.validBefore > now) return false;
				expiredFingerprints.add(certificateExportFingerprint(contents));
				return true;
			});
		}
	}
	if (!entries.includes("exports")) return;
	const exportsDir = path.join(directory, "exports");
	for (const scope of cacheEntries(exportsDir)) {
		if (!/^[a-f0-9]{64}$/.test(scope)) continue;
		const dir = path.join(exportsDir, scope);
		for (const name of cacheEntries(dir)) {
			if (/^[a-f0-9]{64}\.json$/.test(name)) {
				// Earlier receipts only recorded the certificate fingerprint.
				pruneFile(
					path.join(dir, name),
					(contents) =>
						expiredRecord(contents, now) ||
						expiredFingerprints.has(name.slice(0, -5)),
				);
			}
		}
	}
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
	// The signed start time includes a clock-skew allowance, not usable TTL.
	const receivedAt = certificate?.received_at_ms;
	const renewalWindow =
		typeof receivedAt === "number" && receivedAt < expiresAt
			? Math.min(CERTIFICATE_RENEWAL_WINDOW_MS, (expiresAt - receivedAt) / 4)
			: CERTIFICATE_RENEWAL_WINDOW_MS;
	return (
		certificate !== undefined &&
		certificate.public_key_fingerprint === expected.publicKeyFingerprint &&
		certificate.stable_cvm_id === expected.stableCvmId &&
		certificate.auth_scope === expected.authScope &&
		Number.isFinite(expiresAt) &&
		expiresAt > (expected.now ?? Date.now()) + renewalWindow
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
	readonly account: string;
	readonly stableCvmId: string;
	readonly issuanceAppId: string;
	readonly publicKeyFingerprint: string;
}): string {
	return JSON.stringify(parts);
}

/**
 * Identify the authenticated account without touching the API credential, so
 * certificates are never shared between users or workspaces.
 */
export async function resolveCertificateAccount(
	client: CliApiClient,
): Promise<string> {
	const result = await safeGetCurrentUser(client);
	if (!result.success) {
		throw new Error("Cannot identify the authenticated account.");
	}
	const { user, workspace } = result.data;
	return JSON.stringify({
		user: user.id ?? user.username,
		workspace: workspace.id,
	});
}

function certificateExportDirectory(
	cacheKey: string,
	outputPath: string,
): string {
	const name = createHash("sha256")
		.update(JSON.stringify({ cacheKey, outputPath: path.resolve(outputPath) }))
		.digest("hex");
	return path.join(certificateCacheDir(), "exports", name);
}

export function sshCertificateFileFingerprint(contents: string): string {
	return createHash("sha256").update(contents).digest("hex");
}

export function certificateExportFingerprint(certificate: string): string {
	return sshCertificateFileFingerprint(`${certificate.trim()}\n`);
}

function certificateExportReceiptPath(
	cacheKey: string,
	outputPath: string,
	fingerprint: string,
): string {
	return path.join(
		certificateExportDirectory(cacheKey, outputPath),
		`${fingerprint}.json`,
	);
}

/** Verify one immutable ownership receipt without enumerating historical exports. */
export function hasSshCertificateExportReceipt(
	cacheKey: string,
	outputPath: string,
	fingerprint: string,
): boolean {
	if (!/^[0-9a-f]{64}$/.test(fingerprint)) return false;
	const directory = certificateExportDirectory(cacheKey, outputPath);
	const receiptPath = certificateExportReceiptPath(
		cacheKey,
		outputPath,
		fingerprint,
	);
	try {
		if (
			!ownedPath(certificateCacheDir(), true) ||
			!ownedPath(path.dirname(directory), true) ||
			!ownedPath(directory, true)
		)
			return false;
		for (const file of [receiptPath, path.join(directory, "published")]) {
			if (!ownedPath(file)) continue;
			const receipt: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
			if (
				typeof receipt === "object" &&
				receipt !== null &&
				"fingerprint" in receipt &&
				receipt.fingerprint === fingerprint
			)
				return true;
		}
		return false;
	} catch {
		return false;
	}
}

/** Atomically store immutable proof scoped to this cache identity and output path. */
export function storeSshCertificateExportReceipt(
	cacheKey: string,
	outputPath: string,
	fingerprint: string,
	expiresAt?: string,
): void {
	if (!/^[0-9a-f]{64}$/.test(fingerprint)) {
		throw new Error("Invalid SSH certificate export fingerprint.");
	}
	const directory = certificateExportDirectory(cacheKey, outputPath);
	ensurePrivateDirectory(certificateCacheDir());
	ensurePrivateDirectory(path.dirname(directory));
	ensurePrivateDirectory(directory);
	const receiptPath = certificateExportReceiptPath(
		cacheKey,
		outputPath,
		fingerprint,
	);
	const temporaryPath = path.join(
		directory,
		`.${fingerprint}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
	);
	try {
		fs.writeFileSync(
			temporaryPath,
			`${JSON.stringify({ fingerprint, expires_at: expiresAt })}\n`,
			{
				encoding: "utf8",
				mode: 0o600,
				flag: "wx",
			},
		);
		fs.linkSync(temporaryPath, receiptPath);
	} catch (error) {
		if (
			!(error instanceof Error) ||
			!("code" in error) ||
			error.code !== "EEXIST"
		) {
			throw error;
		}
		if (!hasSshCertificateExportReceipt(cacheKey, outputPath, fingerprint)) {
			throw new Error(
				`Refusing to use an invalid SSH certificate receipt: ${receiptPath}`,
			);
		}
	} finally {
		if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
	}
}

/** Keep one path- and context-bound proof for renewal after the certificate expires. */
export function recordPublishedCertificate(
	cacheKey: string,
	outputPath: string,
	certificate: string,
): void {
	const directory = certificateExportDirectory(cacheKey, outputPath);
	const fingerprint = certificateExportFingerprint(certificate);
	ensurePrivateDirectory(certificateCacheDir());
	ensurePrivateDirectory(path.dirname(directory));
	atomicWritePrivateFile(
		path.join(directory, "published"),
		JSON.stringify({ fingerprint }),
	);
}

/** Format a path as an OpenSSH config value for the CertificateFile option. */
export function sshCertificateFileOption(filePath: string): string {
	const resolvedPath = resolveSshIdentityPath(filePath);
	if (!/[\s#"'\\]/.test(resolvedPath)) return `CertificateFile=${resolvedPath}`;
	return `CertificateFile="${resolvedPath.replace(/["\\]/g, "\\$&")}"`;
}

export async function getOrIssueCvmSshCertificate(options: {
	readonly client: CliApiClient;
	readonly cvmId: string;
	readonly stableCvmId: string;
	readonly issuanceAppId: string;
	readonly publicKey: string;
	readonly apiBaseUrl: string;
	readonly workspace: string;
	readonly account: string;
	readonly currentInstanceId?: string;
}): Promise<{
	certificate: CachedSshCertificate;
	cacheKey: string;
	certificateFile: string;
	/** True when served from the local cache without asking the API. */
	reused: boolean;
}> {
	const publicKeyFingerprint = sshKeyFingerprint(options.publicKey);
	if (!publicKeyFingerprint) throw new Error("Invalid SSH public key.");
	const apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, "");
	const authScope = JSON.stringify({
		apiBaseUrl,
		workspace: options.workspace,
		account: options.account,
	});
	const cacheKey = certificateCacheKey({
		apiBaseUrl,
		workspace: options.workspace,
		account: options.account,
		stableCvmId: options.stableCvmId,
		issuanceAppId: options.issuanceAppId,
		publicKeyFingerprint,
	});
	pruneExpiredCertificates(Date.now());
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
		return { certificate: current, cacheKey, certificateFile, reused: true };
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
		received_at_ms: Date.now(),
		public_key_fingerprint: publicKeyFingerprint,
		stable_cvm_id: options.stableCvmId,
		auth_scope: authScope,
	};
	const certificateFile = getCertificateFilePath(cacheKey, issued.certificate);
	writeSshCertificateFile(certificateFile, issued.certificate, [
		certificateExportFingerprint(issued.certificate),
	]);
	storeCachedSshCertificate(cacheKey, issued);
	return { certificate: issued, cacheKey, certificateFile, reused: false };
}

interface ParsedSshCertificate {
	readonly publicKeyFingerprint: string;
	readonly signingCaFingerprint: string | undefined;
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
		const signingCaFingerprint = result.stdout.match(
			/Signing CA:.*\b(SHA256:[A-Za-z0-9+/]+)\b/m,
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
		const inlineValue = lines[principalHeader].slice(
			lines[principalHeader].indexOf(":") + 1,
		);
		const inlinePrincipal = inlineValue.startsWith(" ")
			? inlineValue.slice(1)
			: inlineValue;
		if (inlinePrincipal) principals.push(inlinePrincipal);
		const principalIndent =
			lines[principalHeader].match(/^\s*/)?.[0].length ?? 0;
		for (let index = principalHeader + 1; index < lines.length; index += 1) {
			const line = lines[index];
			const indentation = line.match(/^\s*/)?.[0].length ?? 0;
			const heading = line.trim();
			// OpenSSH indents principal values farther than section headings. Only
			// recognize known section headings at the section's indentation: a
			// principal itself may legally contain a colon.
			if (
				indentation <= principalIndent &&
				/^(Critical Options|Extensions):/.test(heading)
			) {
				break;
			}
			// OpenSSH indents principal entries eight spaces beyond the section
			// heading. Remove only that formatting indentation: trimming would
			// turn a principal with trailing spaces into a different identity and
			// discard a whitespace-only extra principal.
			principals.push(line.slice(principalIndent + 8));
		}
		return {
			publicKeyFingerprint,
			signingCaFingerprint,
			principals,
			validAfter,
			validBefore,
		};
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

/** The fingerprint of the CA that signed an OpenSSH user certificate. */
export function certificateSigningCaFingerprint(
	certificate: string,
): string | undefined {
	return parseSshCertificate(certificate)?.signingCaFingerprint;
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
	ownership:
		| readonly string[]
		| {
				readonly hasReceipt: (fingerprint: string) => boolean;
				readonly storeReceipt: (fingerprint: string) => void;
		  } = [],
): void {
	const resolvedPath = resolveSshIdentityPath(filePath);
	const content = `${certificate.trim()}\n`;
	const usesReceipts = "hasReceipt" in ownership;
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
			const currentContents = fs.readFileSync(resolvedPath, "utf8");
			const currentFingerprint = sshCertificateFileFingerprint(currentContents);
			const owned = usesReceipts
				? ownership.hasReceipt(currentFingerprint)
				: ownership.includes(currentFingerprint);
			if (!owned) {
				throw new Error(
					`Refusing to overwrite an unrelated file: ${resolvedPath}`,
				);
			}
			if (currentContents === content && (stat.mode & 0o777) === 0o600) {
				return;
			}
			// Keep the authorized file present until the fully written private temp
			// atomically replaces it. Recheck the path identity before rename so a
			// changed destination is not replaced based on stale validation.
			const currentStat = fs.lstatSync(resolvedPath);
			if (
				!currentStat.isFile() ||
				currentStat.isSymbolicLink() ||
				currentStat.dev !== stat.dev ||
				currentStat.ino !== stat.ino ||
				(process.getuid && currentStat.uid !== process.getuid()) ||
				sshCertificateFileFingerprint(fs.readFileSync(resolvedPath, "utf8")) !==
					currentFingerprint
			) {
				throw new Error(
					`Refusing to replace a changed certificate path: ${resolvedPath}`,
				);
			}
			if (usesReceipts) {
				ownership.storeReceipt(sshCertificateFileFingerprint(content));
			}
			fs.renameSync(temporaryPath, resolvedPath);
		} else {
			if (usesReceipts) {
				ownership.storeReceipt(sshCertificateFileFingerprint(content));
			}
			fs.linkSync(temporaryPath, resolvedPath);
			fs.unlinkSync(temporaryPath);
		}
	} finally {
		if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
	}
}
