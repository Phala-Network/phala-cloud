import { CvmIdSchema } from "@phala/cloud";
import { composeHasSshUserCaKeys } from "@/src/commands/deploy/dev-box";
import { defineCommand } from "@/src/core/define-command";
import { isInJsonMode } from "@/src/core/json-mode";
import type { CommandContext } from "@/src/core/types";
import { getClientWithAuth } from "@/src/lib/client";
import { logger } from "@/src/utils/logger";
import {
	getOrIssueCvmSshCertificate,
	resolveCertificateAccount,
	getSshPublicKey,
	hasSshCertificateExportReceipt,
	recordPublishedCertificate,
	resolveSshIdentityPath,
	sshCertificateFileOption,
	storeSshCertificateExportReceipt,
	writeSshCertificateFile,
} from "@/src/utils/ssh-certificates";
import {
	buildHostname,
	buildSshOptions,
	fetchCvmInfo,
	findDefaultSshKey,
	parseGatewayDomain,
	selectPort,
	shellEscape,
} from "@/src/utils/ssh-utils";
import {
	type SshKeysCertificateCommandInput,
	sshKeysCertificateCommandMeta,
	sshKeysCertificateCommandSchema,
} from "./command";

async function runSshKeysCertificateCommand(
	input: SshKeysCertificateCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		if (!context.cvmId) {
			context.fail(
				"No CVM ID provided. Either pass a CVM ID as argument or configure it in phala.toml.",
			);
			return 1;
		}
		const { cvmId } = CvmIdSchema.parse(context.cvmId);
		const selectedIdentity = input.keyFile ?? findDefaultSshKey();
		if (!selectedIdentity) {
			throw new Error(
				"No SSH private key found. Specify one with --key-file or generate one with ssh-keygen.",
			);
		}
		const identityPath = resolveSshIdentityPath(selectedIdentity);
		const publicKey = getSshPublicKey(identityPath);
		const { client, auth } = await getClientWithAuth(context);
		const cvmInfo = await fetchCvmInfo(client, cvmId);
		const compose = await client.getCvmComposeFile({ id: cvmId });
		if (!composeHasSshUserCaKeys(compose.docker_compose_file ?? "")) {
			throw new Error(
				"This CVM compose does not declare SSH_USER_CA_KEYS on a dev-box service.",
			);
		}
		const account = await resolveCertificateAccount(client);
		const issued = await getOrIssueCvmSshCertificate({
			client,
			cvmId,
			stableCvmId: cvmInfo.stableCvmId,
			issuanceAppId: cvmInfo.appId,
			currentInstanceId: cvmInfo.currentInstanceId,
			publicKey,
			apiBaseUrl: auth.baseURL,
			workspace: auth.workspace ?? auth.profileName,
			account,
		});
		const outputPath = resolveSshIdentityPath(
			input.output ?? `${identityPath}-cert.pub`,
		);
		writeSshCertificateFile(outputPath, issued.certificate.certificate, {
			hasReceipt: (fingerprint) =>
				hasSshCertificateExportReceipt(
					issued.cacheKey,
					outputPath,
					fingerprint,
				),
			storeReceipt: (fingerprint) =>
				storeSshCertificateExportReceipt(
					issued.cacheKey,
					outputPath,
					fingerprint,
					issued.certificate.expires_at,
				),
		});
		recordPublishedCertificate(
			issued.cacheKey,
			outputPath,
			issued.certificate.certificate,
		);

		const gateway = parseGatewayDomain(cvmInfo.gatewayDomain);
		const hostname = buildHostname(issued.certificate.principal, gateway.host);
		const port = selectPort("443", gateway.port);
		const sshArgs = [
			"-i",
			identityPath,
			"-o",
			sshCertificateFileOption(outputPath),
			...buildSshOptions(false, "30", hostname),
			"-p",
			port,
			`root@${hostname}`,
		];
		const sshCommand = `ssh ${sshArgs.map(shellEscape).join(" ")}`;
		const result = {
			certificate_file: outputPath,
			expires_at: issued.certificate.expires_at,
			key_id: issued.certificate.key_id,
			principal: issued.certificate.principal,
			principal_type: issued.certificate.principal_type,
			ssh_command: sshCommand,
			reused: issued.reused,
		};
		if (isInJsonMode()) {
			context.success(result);
		} else {
			if (issued.reused) {
				logger.success(
					`Reused the cached SSH certificate (issued earlier, valid until ${issued.certificate.expires_at}). It was not re-checked with Phala Cloud.`,
				);
				logger.info(`Certificate file: ${outputPath}`);
			} else {
				logger.success(`Wrote SSH certificate to ${outputPath}`);
			}
			logger.info(
				`Principal: ${issued.certificate.principal} (${issued.certificate.principal_type})`,
			);
			logger.info(`Valid until: ${issued.certificate.expires_at}`);
			logger.info(
				"Connect with this command; the gateway SNI uses the issued principal:",
			);
			context.stdout.write(`${sshCommand}\n`);
		}
		return 0;
	} catch (error) {
		context.failWithError(error, {
			operation: "Issue SSH certificate",
			debug: Boolean((input as { debug?: boolean }).debug),
		});
		return 1;
	}
}

export const sshKeysCertificateCommand = defineCommand({
	path: ["ssh-keys", "certificate"],
	meta: sshKeysCertificateCommandMeta,
	schema: sshKeysCertificateCommandSchema,
	handler: runSshKeysCertificateCommand,
});

export default sshKeysCertificateCommand;
