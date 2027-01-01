import {
	cvmIdOption,
	interactiveOption,
	maxGasUsdOption,
	privateKeyOption,
	rpcUrlOption,
	transactionHashOption,
	useCloudAaOption,
	uuidOption,
} from "@/src/core/common-flags";
import type { CommandMeta } from "@/src/core/types";
import { platformListSchema } from "@/src/lib/attestation-platforms";
import { portClosureSchema } from "@/src/lib/port-policy";
import { confirmPortClosureOption } from "@/src/lib/port-policy-confirmation";
import {
	DEFAULT_DISK_SIZE,
	DEFAULT_MEMORY,
	DEFAULT_VCPU,
} from "@/src/utils/constants";
import { z } from "zod";

export {
	ATTESTATION_PLATFORMS,
	expandPlatformAlias,
	PLATFORM_ALIASES,
} from "@/src/lib/attestation-platforms";

export const deployCommandMeta: CommandMeta = {
	name: "deploy",
	category: "deploy",
	description: "Deploy new CVM or update existing one",
	stability: "stable",
	arguments: [],
	options: [
		cvmIdOption,
		uuidOption,
		interactiveOption,
		confirmPortClosureOption,
		{
			name: "debug",
			description: "Enable debug logging",
			type: "boolean",
			target: "debug",
			group: "advanced",
		},
		{
			name: "name",
			shorthand: "n",
			description: "CVM name (defaults to directory name)",
			type: "string",
			target: "name",
			group: "basic",
		},
		{
			name: "compose",
			shorthand: "c",
			description: "Path to Docker Compose file (default: docker-compose.yml)",
			type: "string",
			target: "compose",
			group: "basic",
		},
		{
			name: "instance-type",
			shorthand: "t",
			description: "Instance type (e.g., tdx.small, auto-selected if omitted)",
			type: "string",
			target: "instanceType",
			group: "basic",
		},
		{
			name: "gpu-rental",
			description:
				"Deploy a GPU instance type as a GPU rental order with default terms unless the workspace has reserved GPUs. On by default for GPU instance types; --no-gpu-rental deploys without an order. Create only.",
			type: "boolean",
			target: "gpuRental",
			negatedName: "no-gpu-rental",
			group: "basic",
		},
		{
			name: "yes",
			shorthand: "y",
			description:
				"Place a GPU rental order without asking for confirmation. Only an interactive terminal asks.",
			type: "boolean",
			target: "yes",
			group: "basic",
		},
		{
			name: "vcpu",
			description: "Use --instance-type instead",
			type: "string",
			target: "vcpu",
			deprecated: true,
			group: "deprecated",
		},
		{
			name: "memory",
			description: "Use --instance-type instead",
			type: "string",
			target: "memory",
			deprecated: true,
			group: "deprecated",
		},
		{
			name: "disk-size",
			description: `Disk size with unit (e.g., 50G, default: ${DEFAULT_DISK_SIZE}GB)`,
			type: "string",
			target: "diskSize",
			group: "advanced",
		},
		{
			name: "fs",
			description: "Filesystem type (ext4 or zfs, default: zfs)",
			type: "string",
			target: "fs",
			group: "advanced",
		},
		{
			name: "image",
			description:
				"OS image name (the newest production image if omitted; name a dev image to use one)",
			type: "string",
			target: "image",
			group: "advanced",
		},
		{
			name: "region",
			shorthand: "r",
			description: "Preferred region (e.g., us-west, auto-selected if omitted)",
			type: "string",
			target: "region",
			group: "basic",
		},
		{
			name: "node",
			description:
				"Physical node name, such as usw5. Auto-selected if omitted.",
			type: "string",
			target: "node",
			group: "advanced",
		},
		{
			name: "env",
			shorthand: "e",
			description:
				"Environment variable (KEY=VALUE) or env file path (repeatable)",
			type: "string[]",
			target: "env",
			group: "basic",
		},
		{
			name: "env-file",
			description: "Use -e instead",
			type: "string",
			target: "envFile",
			deprecated: true,
			group: "deprecated",
		},
		{
			name: "kms",
			description:
				"KMS contract slug (default: phala; e.g. phala, eth, fast-eth, base — run 'phala kms list' to see available contracts)",
			type: "string",
			target: "kms",
			group: "basic",
		},
		{
			// Removed: kept only so the parser recognizes it and runDeploy can fail
			// with a migration message instead of "unknown option".
			name: "kms-id",
			description: "Removed. Use --kms <slug> instead",
			type: "string",
			target: "kmsId",
			hidden: true,
			deprecated: true,
			group: "deprecated",
		},
		{
			name: "kms-contract",
			description: "KMS contract address",
			type: "string",
			target: "kmsContract",
			group: "advanced",
		},
		{
			name: "kms-contract-id",
			description: "KMS contract ID",
			type: "string",
			target: "kmsContractId",
			group: "advanced",
		},
		{
			name: "key-provider-mode",
			description: "Key provider mode: kms or local",
			type: "string",
			target: "keyProviderMode",
			group: "advanced",
		},
		{
			name: "experimental-key-provider-type",
			description:
				"Set key_provider in compose (kms, local, tpm). Backend resolves key_provider_id for kms; local/tpm require manual key_provider_id. Reports the MrConfigV3 measurement after provision — its instance_id is minted on first boot, so before then only the document inputs are known.",
			type: "string",
			target: "experimentalKeyProviderType",
			group: "advanced",
		},
		{
			name: "skip-gateway",
			description: "Skip gateway matching",
			type: "boolean",
			target: "skipGateway",
			group: "advanced",
		},
		{
			name: "custom-app-id",
			description:
				"Custom App ID (requires --nonce for PHALA KMS) or an existing on-chain app contract",
			type: "string",
			target: "customAppId",
			group: "advanced",
		},
		{
			name: "nonce",
			description:
				"Nonce for deterministic app_id (requires --custom-app-id, PHALA KMS only)",
			type: "string",
			target: "nonce",
			group: "advanced",
		},
		{
			name: "pre-launch-script",
			description:
				"Path to pre-launch script (an empty file uses the Phala Cloud default)",
			type: "string",
			target: "preLaunchScript",
			group: "advanced",
		},
		{
			name: "no-pre-launch-script",
			description:
				"Deploy without any pre-launch script (do not use the Phala Cloud default)",
			type: "boolean",
			target: "noPreLaunchScript",
			group: "advanced",
		},
		{
			name: "runner",
			description:
				"App runner: docker-compose (default), nerdctl-compose, or bash. With bash, --compose is the script to run. nerdctl-compose and bash need the compose_advanced feature. Create only.",
			type: "string",
			target: "runner",
			group: "advanced",
		},
		{
			name: "app-compose",
			description:
				"Path to a whole app-compose JSON file, sent instead of --compose and the compose flags. Needs the compose_advanced feature. Create only.",
			type: "string",
			target: "appCompose",
			group: "advanced",
		},
		{
			name: "init-script",
			description:
				"Init script provided by Phala Cloud to run on every boot (repeatable), e.g. docker_cleanup. Run `phala cvms init-scripts <cvm>` to see what is available. On update, replaces the current set.",
			type: "string[]",
			target: "initScript",
			group: "advanced",
		},
		{
			name: "clear-init-scripts",
			description:
				"Remove every init script from an existing CVM. Cannot be combined with --init-script. Update only.",
			type: "boolean",
			target: "clearInitScripts",
			group: "advanced",
		},
		{
			name: "launch-token",
			description:
				"Launch token (at least 32 bytes) the CVM must boot with. Create only.",
			type: "string",
			target: "launchToken",
			group: "advanced",
		},
		{
			name: "generate-launch-token",
			description:
				"Gate the CVM with a launch token Phala Cloud generates for a new app (shown once), or with the app's existing token. Create only.",
			type: "boolean",
			target: "generateLaunchToken",
			group: "advanced",
		},
		{
			name: "launch-token-hash",
			description:
				'Set requirements.launch_token_hash of an existing CVM and restart it now; "" removes it. To stage the change and apply it later, use `phala apps launch-token set`. Update only.',
			type: "string",
			target: "launchTokenHash",
			group: "advanced",
		},
		{
			name: "event-log-version",
			description: "Event log digest format: 1 or 2 (dstack OS 0.6.0+)",
			type: "string",
			target: "eventLogVersion",
			group: "advanced",
		},
		{
			name: "ephemeral-data-disk",
			description:
				"Format the data disk on every boot (dstack OS 0.6.3+). Turning it on for an existing CVM needs --confirm-data-wipe.",
			type: "boolean",
			target: "ephemeralDataDisk",
			negatedName: "no-ephemeral-data-disk",
			group: "advanced",
		},
		{
			name: "gpu-policy",
			description:
				"Set the GPU policy of a GPU CVM: attestation-off or devtools. Replaces the stored policy on an existing CVM. See phala gpu-policy --help",
			type: "string",
			target: "gpuPolicy",
			argumentName: "preset",
			group: "advanced",
		},
		{
			name: "gpu-policy-file",
			description:
				"Set the GPU policy of a GPU CVM from a JSON object file, sent exactly as written. Replaces the stored policy on an existing CVM",
			type: "string",
			target: "gpuPolicyFile",
			argumentName: "path",
			group: "advanced",
		},
		{
			name: "platform",
			description:
				"Attestation platform the CVM may boot on (repeatable, or comma-separated): dstack-tdx, dstack-gcp-tdx, dstack-amd-sev-snp, dstack-nitro-enclave or dstack-aws-nitro-tpm, or the aliases tdx, gcp, sev/snp, nitro and tpm. Sets requirements.platforms (dstack OS 0.6.0+); without it the CVM boots on any platform the KMS admits. On update, replaces the current list.",
			type: "string[]",
			target: "platform",
			group: "advanced",
		},
		{
			name: "gateway",
			description: "Route the CVM through the gateway (default: true)",
			type: "boolean",
			target: "gateway",
			negatedName: "no-gateway",
			group: "advanced",
		},
		{
			name: "confirm-data-wipe",
			description:
				"Confirm an update that turns on an init script or --ephemeral-data-disk that erases data or leaves existing container data on disk unused. Update only.",
			type: "boolean",
			target: "confirmDataWipe",
			group: "advanced",
		},
		privateKeyOption,
		rpcUrlOption,
		useCloudAaOption,
		maxGasUsdOption,
		{
			name: "wait",
			description:
				"Wait for the deployment to finish, including on-chain finality when required. New CVM: wait until it is running. Update (--cvm-id): wait until the CVM is running again, or stays stopped if it was not running before the update. With --commit, requires an API key that can read the CVM. Not supported for GPU rental orders",
			type: "boolean",
			target: "wait",
			group: "basic",
		},
		{
			name: "force-stop",
			description:
				"Force stop an existing CVM instead of requesting graceful shutdown",
			type: "boolean",
			target: "forceStop",
			group: "advanced",
		},
		{
			name: "ssh-pubkey",
			description:
				"[DEPRECATED] Inject a local public key via DSTACK_AUTHORIZED_KEYS. Prefer `phala ssh-keys add` and `phala ssh-keys grant`.",
			type: "string",
			target: "sshPubkey",
			deprecated: true,
			group: "deprecated",
		},
		{
			name: "dev",
			aliases: ["dev-os"],
			description:
				"Enable SSH access. Without --image, a new CVM gets the newest dstack release and an update keeps the CVM's OS image, failing if that image cannot serve SSH. On dstack 0.6+ it adds a dev-box service and saves it to your local compose file before deploying (a diff is shown); below 0.6 (with --image) it deploys the dev image. An update without the flag keeps it",
			type: "boolean",
			target: "devOs",
			negatedName: "no-dev-os",
			group: "basic",
		},
		{
			name: "upgrade-dev-box",
			description:
				"With --dev on an update, reset the dev box to the Phala Cloud template: replaces a legacy dev box, goes back from your own SSH CA (--ssh-ca), and picks up a rotated Phala Cloud CA. Without it the deployed settings are kept",
			type: "boolean",
			target: "upgradeDevBox",
			group: "basic",
		},
		{
			name: "ssh-ca",
			description:
				"With --dev, make the dev box trust your own SSH CA instead of the Phala Cloud one. Takes a file of ssh-ed25519 CA public keys, or one key. On a CVM with the certificate dev box it replaces the CA without --dev",
			type: "string",
			target: "sshCa",
			group: "basic",
		},
		{
			name: "prepare-only",
			description:
				"Check an update without applying it. Returns the compose hash and generates a commit token only when on-chain registration is needed.",
			type: "boolean",
			target: "prepareOnly",
			group: "advanced",
		},
		{
			name: "commit",
			description:
				"Commit a previously prepared update using a commit token. Requires --token; --compose-hash and --transaction-hash are read from the token when omitted.",
			type: "boolean",
			target: "commit",
			group: "advanced",
		},
		{
			name: "token",
			description: "Commit token from a prepare-only update.",
			type: "string",
			target: "token",
			group: "advanced",
		},
		{
			name: "compose-hash",
			description:
				"Compose hash from a prepare-only update. Optional in --commit mode when the token can provide it.",
			type: "string",
			target: "composeHash",
			group: "advanced",
		},
		transactionHashOption,
		{
			name: "public-logs",
			description: "Make CVM logs publicly accessible (default: true)",
			type: "boolean",
			target: "publicLogs",
			negatedName: "no-public-logs",
		},
		{
			name: "public-sysinfo",
			description: "Make CVM system info publicly accessible (default: true)",
			type: "boolean",
			target: "publicSysinfo",
			negatedName: "no-public-sysinfo",
		},
		{
			name: "public-tcbinfo",
			description: "Make attestation data publicly accessible (default: true)",
			type: "boolean",
			target: "publicTcbinfo",
			negatedName: "no-public-tcbinfo",
		},
		{
			name: "secure-time",
			description: "Enable secure time (default: false)",
			type: "boolean",
			target: "secureTime",
			negatedName: "no-secure-time",
		},
		{
			name: "listed",
			description: "List CVM on the public Trust Center (default: false)",
			type: "boolean",
			target: "listed",
			negatedName: "no-listed",
		},
	],
	examples: [
		// --- New Deployment Examples ---
		{
			name: "Deploy new CVM",
			value: "phala deploy",
		},
		{
			name: "Deploy with environment variables",
			value: "phala deploy -e NODE_ENV=production -e DEBUG=true",
		},
		{
			name: "Deploy with env file",
			value: "phala deploy -e .env",
		},
		{
			name: "Deploy with specific instance type",
			value: "phala deploy --instance-type tdx.medium",
		},
		{
			name: "Deploy a GPU CVM as a GPU rental order",
			value: "phala deploy --instance-type h200.small",
		},
		{
			name: "Deploy to a physical node",
			value: "phala deploy --node usw5",
		},
		{
			name: "Deploy to specific region",
			value: "phala deploy --region us-west",
		},
		{
			name: "Deploy without a pre-launch script",
			value: "phala deploy --no-pre-launch-script",
		},
		{
			name: "Deploy from a whole app-compose file",
			value: "phala deploy --app-compose app-compose.json",
		},
		{
			name: "Deploy with a generated launch token",
			value: "phala deploy --generate-launch-token",
		},
		{
			name: "Deploy with SSH access (newest dstack release)",
			value: "phala deploy --dev",
		},
		{
			name: "Deploy with Ethereum KMS",
			value: "phala deploy --kms eth --private-key <key> --rpc-url <url>",
		},
		{
			name: "Deploy with Fast Ethereum KMS",
			value: "phala deploy --kms fast-eth --private-key <key> --rpc-url <url>",
		},
		// --- Update Existing CVM Examples ---
		{
			name: "Update existing CVM by ID",
			value: "phala deploy --cvm-id app_abc123",
		},
		{
			name: "Update CVM with new compose file and env",
			value:
				"phala deploy --cvm-id my-app --compose ./new-docker-compose.yml -e .env",
		},
		{
			name: "Update CVM and wait for completion",
			value: "phala deploy --cvm-id app_abc123 --wait",
		},
		{
			name: "Update CVM from phala.toml",
			value: "phala deploy",
		},
		// --- Privacy Settings Examples ---
		{
			name: "Deploy with logs and sysinfo disabled",
			value: "phala deploy --no-public-logs --no-public-sysinfo",
		},
		{
			name: "Deploy and list on Trust Center",
			value: "phala deploy --listed",
		},
		{
			name: "Turn on container cleanup for an existing CVM",
			value:
				"phala deploy --cvm-id app_123 --init-script docker_cleanup --confirm-data-wipe",
		},
		{
			name: "Update existing CVM to disable logs",
			value: "phala deploy --cvm-id app_123 --no-public-logs",
		},
		// --- Multisig / Prepare-Only Examples ---
		{
			name: "Prepare update for multisig approval",
			value:
				"phala deploy --cvm-id app_123 --prepare-only -c docker-compose.yml",
		},
		{
			name: "Commit a prepared update",
			value:
				"phala deploy --cvm-id app_123 --commit --token <token> --compose-hash 0x... --transaction-hash 0x...",
		},
	],
};

export const deployCommandSchema = z
	.object({
		compose: z.string().optional(),
		json: z.boolean().default(false),
		debug: z.boolean().default(false),
		apiToken: z.string().optional(),
		name: z.string().optional(),
		instanceType: z.string().optional(),
		gpuRental: z.boolean().optional(),
		vcpu: z.string().optional(),
		memory: z.string().optional(),
		diskSize: z.string().optional(),
		fs: z.enum(["ext4", "zfs"]).optional(),
		image: z.string().optional(),
		region: z.string().optional(),
		node: z.string().min(1).optional(),
		env: z.array(z.string()).optional(),
		envFile: z.string().optional(),
		interactive: z.boolean().default(false),
		// No schema default: an update must tell an explicit --kms apart from
		// the phala default that resolveKmsSelection applies on create.
		kms: z
			.string()
			.trim()
			.min(1)
			.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/i, "Invalid KMS contract slug")
			.optional(),
		kmsId: z.string().optional(),
		kmsContract: z.string().optional(),
		kmsContractId: z.string().optional(),
		keyProviderMode: z.enum(["kms", "local"]).optional(),
		experimentalKeyProviderType: z.enum(["kms", "local", "tpm"]).optional(),
		skipGateway: z.boolean().optional(),
		cvmId: z.string().optional(),
		customAppId: z.string().optional(),
		nonce: z.string().optional(),
		preLaunchScript: z.string().optional(),
		noPreLaunchScript: z.boolean().default(false),
		privateKey: z.string().optional(),
		rpcUrl: z.string().optional(),
		useCloudAa: z.boolean().default(false),
		maxGasUsd: z.number().nonnegative().optional(),
		wait: z.boolean().default(false),
		yes: z.boolean().optional(),
		forceStop: z.boolean().default(false),
		sshPubkey: z.string().optional(),
		devOs: z.boolean().optional(),
		upgradeDevBox: z.boolean().optional(),
		sshCa: z.string().optional(),
		publicLogs: z.boolean().optional(),
		publicSysinfo: z.boolean().optional(),
		publicTcbinfo: z.boolean().optional(),
		secureTime: z.boolean().optional(),
		listed: z.boolean().optional(),
		prepareOnly: z.boolean().default(false),
		commit: z.boolean().default(false),
		token: z.string().optional(),
		composeHash: z.string().optional(),
		transactionHash: z.string().optional(),
		runner: z.enum(["docker-compose", "nerdctl-compose", "bash"]).optional(),
		appCompose: z.string().optional(),
		initScript: z.array(z.string()).optional(),
		clearInitScripts: z.boolean().optional(),
		launchToken: z.string().optional(),
		launchTokenHash: z.string().optional(),
		generateLaunchToken: z.boolean().optional(),
		eventLogVersion: z.enum(["1", "2"]).optional(),
		ephemeralDataDisk: z.boolean().optional(),
		gpuPolicy: z.string().optional(),
		gpuPolicyFile: z.string().optional(),
		platform: platformListSchema.optional(),
		gateway: z.boolean().optional(),
		confirmDataWipe: z.boolean().optional(),
		confirmClose: z.array(portClosureSchema).optional(),
	})
	.superRefine((input, context) => {
		if (input.noPreLaunchScript && input.preLaunchScript !== undefined) {
			context.addIssue({
				code: z.ZodIssueCode.custom,
				message:
					"--no-pre-launch-script cannot be used with --pre-launch-script",
				path: ["noPreLaunchScript"],
			});
		}
	});

export type DeployCommandInput = z.infer<typeof deployCommandSchema>;
