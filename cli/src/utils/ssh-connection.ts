import {
	composeHasPlatformCaDevBox,
	composeHasSshUserCaKeys,
	composeSshUserCaKeys,
} from "@/src/commands/deploy/dev-box";
import type { CommandContext } from "@/src/core/types";
import { type CliApiClient, getClientWithAuth } from "@/src/lib/client";
import { logger, normalizeCliError } from "./logger";
import {
	certificateSigningCaFingerprint,
	getOrIssueCvmSshCertificate,
	resolveCertificateAccount,
	getSshPublicKey,
	resolveSshIdentityPath,
	sshCertificateFileOption,
} from "./ssh-certificates";
import {
	buildHostname,
	CvmNotRunningError,
	findDefaultSshKeys,
	hasSshAccess,
	isLegacyDevOs,
	NoGatewayError,
	normalizeCvmInfo,
	parseGatewayDomain,
	selectPort,
	sshKeyFingerprint,
} from "./ssh-utils";

interface ConnectionOptions {
	context: CommandContext;
	cvmId: string;
	gatewayDomain?: string;
	port: string;
	certificate: boolean;
	identities: readonly string[];
	requiredValueError?: string;
	identityHint?: string;
}

class UntrustedPlatformCaError extends Error {
	constructor() {
		super(
			"This dev box does not trust the Phala Cloud SSH CA. Connect without --certificate and use your own key or certificate.",
		);
	}
}

/** The certificate service refused this particular key. */
function isUnauthorizedKey(error: unknown): boolean {
	const { httpStatus, errorCode } = normalizeCliError(error);
	return httpStatus === 403 && errorCode === "ERR-21-002";
}

/** The deployed compose when its dev box signs in with certificates. */
async function certificateCompose(
	client: CliApiClient,
	cvmId: string,
	required: boolean,
) {
	let compose: string;
	try {
		compose =
			(await client.getCvmComposeFile({ id: cvmId })).docker_compose_file ?? "";
	} catch (error) {
		if (required) throw error;
		logger.warn(
			"Could not read the deployed compose. Trying plain SSH without a certificate.",
		);
		return undefined;
	}
	const enabled = composeHasSshUserCaKeys(compose);
	if (required && !enabled) {
		throw new Error(
			"This CVM compose does not declare SSH_USER_CA_KEYS on a dev-box service.",
		);
	}
	return enabled ? compose : undefined;
}

/** Resolve the same gateway, principal and authentication options for SSH and SCP. */
export async function resolveSshConnection(options: ConnectionOptions) {
	const { context, cvmId, identities, certificate } = options;
	const override =
		options.gatewayDomain ?? context.projectConfig.gateway_domain;
	const requestedPort =
		options.port !== "443"
			? options.port
			: (context.projectConfig.gateway_port?.toString() ?? "443");
	const keys = identities.length ? identities : findDefaultSshKeys();
	function connection(
		domain: string,
		principal: string,
		identity = keys[0],
		certificateFile?: string,
		skippedCertificate = false,
	) {
		const gateway = parseGatewayDomain(domain);
		return {
			hostname: buildHostname(principal, gateway.host),
			port: selectPort(requestedPort, gateway.port),
			identity,
			// The box has a CA, but not one this CLI can get a certificate from.
			skippedCertificate,
			certificateOptions: certificateFile
				? [
						"-o",
						sshCertificateFileOption(certificateFile),
						"-o",
						"IdentitiesOnly=yes",
					]
				: [],
		};
	}

	// An explicit gateway has always allowed connections without API credentials.
	if (override && !certificate)
		return connection(override, cvmId.replace(/^app_/, ""));
	const { client, auth } = await getClientWithAuth(context);
	const info = normalizeCvmInfo(await client.getCvmInfo({ id: cvmId }), cvmId);
	const domain = override || info.gatewayDomain;
	if (!domain) throw new NoGatewayError(cvmId);
	if (info.status !== "running")
		throw new CvmNotRunningError(info.status ?? "unknown", cvmId);
	// A box with an SSH CA reports `enabled_ssh_access: false`, so this is only
	// said once the compose shows no CA.
	const warnWhenSshDisabled = () => {
		if (!override && !hasSshAccess(info)) {
			logger.warn(
				"This CVM has no SSH access enabled. SSH access may not be available.",
			);
		}
	};
	if (isLegacyDevOs(info)) {
		warnWhenSshDisabled();
		if (certificate)
			throw new Error(
				"SSH certificates are not supported by the dstack 0.5 legacy dev OS.",
			);
		return connection(domain, info.appId);
	}
	const compose = await certificateCompose(client, cvmId, certificate);
	if (compose === undefined) {
		warnWhenSshDisabled();
		return connection(domain, info.appId);
	}
	// A CA written as a variable cannot be read here, so trust is unknown and an
	// issued certificate is used.
	const caKeys = composeSshUserCaKeys(compose);
	const trustedCas = caKeys.some((key) => key.includes("$"))
		? undefined
		: caKeys.map(sshKeyFingerprint);
	const issueCertificate = async () => {
		if (options.requiredValueError) throw new Error(options.requiredValueError);
		if (identities.length > 1)
			throw new Error(
				"Certificate mode supports one SSH identity per connection.",
			);
		const account = await resolveCertificateAccount(client);
		for (const [index, key] of keys.entries()) {
			const identity = resolveSshIdentityPath(key);
			try {
				const issued = await getOrIssueCvmSshCertificate({
					client,
					cvmId,
					stableCvmId: info.stableCvmId,
					issuanceAppId: info.appId,
					currentInstanceId: info.currentInstanceId,
					publicKey: getSshPublicKey(identity),
					apiBaseUrl: auth.baseURL,
					workspace: auth.workspace ?? auth.profileName,
					account,
				});
				const signingCa = certificateSigningCaFingerprint(
					issued.certificate.certificate,
				);
				if (trustedCas && !trustedCas.includes(signingCa))
					throw new UntrustedPlatformCaError();
				return connection(
					domain,
					issued.certificate.principal,
					identity,
					issued.certificateFile,
				);
			} catch (error) {
				// Only a key-specific rejection allows trying the next default identity.
				if (!isUnauthorizedKey(error) || index === keys.length - 1) throw error;
			}
		}
		throw new Error(
			`No SSH private key found. Specify one with ${options.identityHint ?? "-- -i <private-key>"} or generate one with ssh-keygen.`,
		);
	};
	try {
		return await issueCertificate();
	} catch (error) {
		if (certificate) throw error;
		if (error instanceof UntrustedPlatformCaError) {
			logger.info(
				"This dev box trusts its own SSH CA. Connecting with your own key.",
			);
		} else if (!identities.length && composeHasPlatformCaDevBox(compose)) {
			// With -i or a CertificateFile the caller may have their own CA.
			throw error;
		} else if (identities.length && isUnauthorizedKey(error)) {
			// Expected on a box with the caller's CA: their key is not a platform one.
			logger.info(
				"Your key is not authorized for a Phala Cloud certificate. Connecting with your own key.",
			);
		} else {
			logger.warn(
				`Could not get an SSH certificate (${normalizeCliError(error).message}). Trying plain SSH with your own key.`,
			);
		}
		return connection(domain, info.appId, keys[0], undefined, true);
	}
}
