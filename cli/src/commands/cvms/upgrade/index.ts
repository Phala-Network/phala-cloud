import fs from "node:fs";
import {
	type EnvVar,
	encryptEnvVars,
	safeGetCvmInfo,
	safePatchCvm,
} from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClient } from "@/src/lib/client";
import { CLOUD_URL } from "@/src/utils/constants";
import { logger } from "@/src/utils/logger";
import { detectFileInCurrentDir, promptForFile } from "@/src/utils/prompts";
import { parseEnv } from "@/src/utils/secrets";
import { deleteSimulatorEndpointEnv } from "@/src/utils/simulator";
import {
	type CvmsUpgradeCommandInput,
	cvmsUpgradeCommandMeta,
	cvmsUpgradeCommandSchema,
} from "./command";

async function ensureComposePath(
	input: CvmsUpgradeCommandInput,
): Promise<string> {
	if (input.compose) {
		return input.compose;
	}

	const possibleFiles = ["docker-compose.yml", "docker-compose.yaml"];
	const detected = detectFileInCurrentDir(
		possibleFiles,
		"Detected docker compose file: {path}",
	);

	return promptForFile(
		"Enter the path to your Docker Compose file:",
		detected,
		"file",
	);
}

async function runCvmsUpgradeCommand(
	input: CvmsUpgradeCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		logger.warn(
			'⚠️  This command is deprecated. Please use "phala deploy" instead.',
		);
		logger.warn(
			"⚠️  This legacy API will be maintained but may have limited support.\n",
		);

		if (!context.cvmId) {
			context.fail(
				"No CVM ID provided. Use --interactive to select interactively.",
			);
			return 1;
		}

		const client = await getClient(context);
		const infoResult = await safeGetCvmInfo(client, context.cvmId);

		if (!infoResult.success) {
			context.failWithError(infoResult.error.cause ?? infoResult.error, {
				operation: "Upgrade CVM",
				debug: Boolean((input as { debug?: boolean }).debug),
			});
			return 1;
		}

		const cvm = infoResult.data;
		if (!cvm) {
			context.fail("CVM not found");
			return 1;
		}

		const resolvedAppId = cvm.app_id;

		const composePath = await ensureComposePath(input);
		let composeString = "";
		if (composePath) {
			try {
				composeString = fs.readFileSync(composePath, "utf8");
			} catch (error) {
				logger.error(
					`Failed to read Docker Compose file: ${
						error instanceof Error ? error.message : String(error)
					}`,
				);
				return 1;
			}
		}

		await deleteSimulatorEndpointEnv();

		if (
			process.env.DSTACK_DOCKER_USERNAME &&
			process.env.DSTACK_DOCKER_PASSWORD
		) {
			logger.info("🔐 Using private DockerHub registry credentials...");
		} else if (
			process.env.DSTACK_AWS_ACCESS_KEY_ID &&
			process.env.DSTACK_AWS_SECRET_ACCESS_KEY &&
			process.env.DSTACK_AWS_REGION &&
			process.env.DSTACK_AWS_ECR_REGISTRY
		) {
			logger.info(
				`🔐 Using private AWS ECR registry: ${process.env.DSTACK_AWS_ECR_REGISTRY}`,
			);
		} else {
			logger.info("🔐 Using public DockerHub registry...");
		}

		let encryptedEnv: string | undefined;
		let envKeys: string[] | undefined;

		if (input.envFile) {
			const pubkey = cvm.kms_info?.encrypted_env_pubkey;
			if (!pubkey) {
				context.fail(
					"Cannot update environment variables: the CVM has no encryption key.",
				);
				return 1;
			}
			try {
				const envs: EnvVar[] = parseEnv([], input.envFile);
				encryptedEnv = await encryptEnvVars(envs, pubkey);
				envKeys = envs.map((env) => env.key);
			} catch (error) {
				logger.error(
					`Failed to read environment file: ${
						error instanceof Error ? error.message : String(error)
					}`,
				);
				return 1;
			}
		}

		const upgradeSpinner = logger.startSpinner(
			`Upgrading CVM app_${resolvedAppId}`,
		);
		// The unified PATCH replaces only the fields it is sent: the compose
		// file and, with --env-file, the allowed env keys and encrypted env.
		const result = await safePatchCvm(client, {
			...context.cvmId,
			docker_compose_file: composeString,
			allowed_envs: envKeys,
			encrypted_env: encryptedEnv,
		});

		if (!result.success) {
			upgradeSpinner.stop(false);
			throw result.error;
		}
		const patched = result.data;
		if (patched.requiresOnChainHash) {
			upgradeSpinner.stop(false);
			logger.error(
				`This CVM uses on-chain KMS: compose hash ${patched.composeHash} must be registered on-chain first. Use "phala deploy --cvm-id app_${resolvedAppId}" instead.`,
			);
			return 1;
		}

		upgradeSpinner.stop(true);

		// no_change: the stored compose already matches, so nothing restarts.
		if ("correlationId" in patched && !patched.correlationId) {
			logger.info("Compose unchanged; nothing to do");
			return 0;
		}

		logger.break();
		logger.success(
			`Your CVM is being upgraded. You can check the dashboard for more details:
${CLOUD_URL}/dashboard/cvms/app_${resolvedAppId}`,
		);
		return 0;
	} catch (error) {
		logger.error(
			`Failed to upgrade CVM: ${error instanceof Error ? error.message : String(error)}`,
		);

		// Note: Use logDetailedError for more detailed error info if needed
		if (input.debug) {
			logger.error("Full Error:", error);
		}

		return 1;
	}
}

export const cvmsUpgradeCommand = defineCommand({
	path: ["cvms", "upgrade"],
	meta: cvmsUpgradeCommandMeta,
	schema: cvmsUpgradeCommandSchema,
	handler: runCvmsUpgradeCommand,
});

export default cvmsUpgradeCommand;
