import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CommandContext } from "@/src/core/types";
import {
	DEFAULT_TIMEOUT_SECONDS,
	type CliApiClient,
	getClient,
	getClientWithKey,
	resolveAuthForContext,
} from "@/src/lib/client";
import { gpuPolicyFromDeployFlags } from "@/src/lib/gpu-policy";
import {
	CLOUD_URL,
	DEFAULT_DISK_SIZE,
	DEFAULT_MEMORY,
	DEFAULT_VCPU,
} from "@/src/utils/constants";
import {
	waitForCvmCreated,
	waitForCvmOperation,
	waitForCvmReady,
} from "@/src/utils/cvms";
import {
	acceptedCvmOperationFields,
	acceptedCvmOperationWaitError,
	formatAcceptedCvmOperation,
	getCvmOperationId,
	untrackedCvmOperationFields,
	waitForAcceptedCvmOperation,
} from "@/src/utils/finality";
import { logger, normalizeCliError } from "@/src/utils/logger";

import {
	getEncryptPubkey,
	verifyAndExtractEnvEncryptPubkey,
} from "@/src/commands/envs/get-encrypt-pubkey";
import { dedupeEnvVars, parseEnvInputs } from "@/src/utils/env-parsing";
import type { RuntimeProjectConfig } from "@/src/utils/project-config";
import { detectFileInCurrentDir, promptForFile } from "@/src/utils/prompts";
import {
	parseDiskSizeInput,
	parseMemoryInput,
	parseSizeWithUnit,
} from "@/src/utils/units";
import {
	type ComposePatch,
	type CvmFinalityWait,
	CvmIdSchema,
	type CreatedGpuRentalOrder,
	type DeployAppAuth,
	DeployAppAuthSchema,
	type EnvVar,
	type GpuRentalPaymentRequired,
	GpuRentalPaymentRequiredError,
	type GpuRentalStageStatus,
	MAX_COMPOSE_PAYLOAD_BYTES,
	PhalaCloudError,
	type MrConfigV3Input,
	type PatchCvmRequest,
	type ProvisionCvmRequest,
	SUPPORTED_CHAINS,
	asHex,
	buildMrConfigV3Document,
	canonicalizeMrConfigV3Document,
	convertToHostname,
	encryptEnvVars,
	getGpuRentalStageStatus,
	getMrConfigIdV3,
	isCreatedGpuRentalOrder,
	isValidHostname,
	parseEnvVars,
	safeCommitCvmProvision,
	safeCommitCvmUpdate,
	safeConfirmCvmPatch,
	safeDeployAppAuth,
	safeGetAvailableNodes,
	safeGetCvmInfo,
	safeGetCvmSshKeys,
	safeGetCvmList,
	safeGetOsImages,
	safeListSshKeys,
	safePatchCvm,
	safeProvisionCvm,
	safeUpdateCvmVisibility,
} from "@phala/cloud";
import dedent from "dedent";
import fs from "fs-extra";
import inquirer from "inquirer";
import {
	DATA_WIPE_CONFIRM_GUIDANCE,
	isDataWipeConfirmError,
} from "@/src/lib/init-scripts";
import {
	resolveWritableComposeFile,
	unifiedDiff,
	writeFileAtomic,
} from "@/src/lib/compose-file";
import {
	type DevOsMode,
	type DevOsPlan,
	type OsImageCatalogEntry,
	carryDeployedDevBox,
	composeHasCertificateDevBox,
	composeHasLegacyDevBox,
	composeHasDevBoxMarkers,
	composeHasCanonicalCertificateDevBox,
	composeAwaitsPlatformCa,
	composeHasSshUserCaKeys,
	imageWithoutDevBoxSupport,
	runsDevOsImage,
	injectDevBoxService,
	keepDeployedDevBoxEnvironment,
	readSshCaKeys,
	setDevBoxSshCa,
	upgradeDevBoxService,
	namesDevOsImage,
	resolveDevOsPlan,
} from "./dev-box";
import { resolveManifestVersionWarning } from "./manifest-version";
import {
	forgetDevOsMode,
	recallDevOsMode,
	rememberDevOsMode,
} from "./dev-os-selection";
import {
	assertNoConflictingSigningFlags,
	deployAppViaCloudAa,
} from "@/src/lib/cloud-aa";
import { runTwoPhaseComposeUpdate } from "@/src/lib/on-chain-update";
import {
	type GatewayPortPolicy,
	GUEST_AGENT_PORT,
	gatewayClosures,
	gatewayPolicyEquivalent,
	gatewayPortIsBlocked,
	readDeclaredPortPolicy,
	unlistedPortWarnings,
} from "@/src/lib/port-policy";
import {
	canConfirmInteractively,
	confirmGatewayClosures,
	portPolicyErrorGuidance,
} from "@/src/lib/port-policy-confirmation";
import { splitPlatformFlag } from "@/src/lib/attestation-platforms";
import type { DeployCommandInput } from "./command";
import {
	createGpuRentalPaymentRecoveryError,
	createRecoveryError,
	getNewContractEnvPubkey,
	isDefinitiveCreateRejection,
} from "./create-finality";
import {
	addGpuRentalPermissionHint,
	confirmGpuRentalOrder,
	describeGpuRentalQuote,
	gpuRentalOrdersCommand,
	resolveGpuRental,
} from "./gpu-rental-order";

type PrivacyConfig = Pick<
	RuntimeProjectConfig,
	"public_logs" | "public_sysinfo" | "listed" | "platforms"
> & { public_tcbinfo?: boolean; secure_time?: boolean };

interface Options {
	name?: string;
	compose?: string;
	instanceType?: string;
	gpuRental?: boolean;
	yes?: boolean;
	vcpu?: string;
	memory?: string;
	diskSize?: string;
	fs?: string;
	image?: string;
	region?: string;
	node?: string;
	env?: string[];
	envFile?: string | boolean;
	interactive?: boolean;
	kms?: string;
	kmsId?: string;
	kmsContract?: string;
	kmsContractId?: string;
	keyProviderMode?: "kms" | "local";
	skipGateway?: boolean;
	cvmId?: string;
	uuid?: string;
	customAppId?: string;
	nonce?: string;
	preLaunchScript?: string;
	noPreLaunchScript?: boolean;
	privateKey?: string;
	rpcUrl?: string;
	useCloudAa?: boolean;
	maxGasUsd?: number;
	json?: boolean;
	debug?: boolean;
	apiToken?: string;
	wait?: boolean;
	forceStop?: boolean;
	sshPubkey?: string;
	devOs?: boolean;
	upgradeDevBox?: boolean;
	sshCa?: string;
	/** Set by the handler, not a flag: the compose file `--dev` edited. */
	composeFileUpdated?: string;
	publicLogs?: boolean;
	publicSysinfo?: boolean;
	publicTcbinfo?: boolean;
	secureTime?: boolean;
	listed?: boolean;
	experimentalKeyProviderType?: "kms" | "local" | "tpm";
	prepareOnly?: boolean;
	commit?: boolean;
	token?: string;
	composeHash?: string;
	transactionHash?: string;
	runner?: "docker-compose" | "nerdctl-compose" | "bash";
	appCompose?: string;
	initScript?: string[];
	clearInitScripts?: boolean;
	launchToken?: string;
	launchTokenHash?: string;
	generateLaunchToken?: boolean;
	eventLogVersion?: "1" | "2";
	ephemeralDataDisk?: boolean;
	gpuPolicy?: string;
	gpuPolicyFile?: string;
	platform?: string[];
	gateway?: boolean;
	confirmDataWipe?: boolean;
	portPolicy?: GatewayPortPolicy;
	[key: string]: unknown;
}

export function applyForceStopOption(
	patchBody: Record<string, unknown>,
	forceStop: boolean | undefined,
): void {
	if (!forceStop) return;
	patchBody.allow_force_stop = true;
}

export function validatePreLaunchScriptOptions(
	options: Pick<Options, "noPreLaunchScript" | "preLaunchScript">,
): void {
	if (options.noPreLaunchScript && options.preLaunchScript !== undefined) {
		throw new Error(
			"--no-pre-launch-script cannot be used with --pre-launch-script",
		);
	}
}

/** Reject a removed flag with a migration hint instead of ignoring it. */
export function assertNoRemovedOptions(options: Pick<Options, "kmsId">): void {
	if (options.kmsId !== undefined) {
		throw new Error(
			"--kms-id has been removed. Use --kms <slug> instead; run `phala kms list` to see available KMS contracts.",
		);
	}
}

/**
 * Flags that set create-time CVM configuration. PATCH /cvms/{id} cannot
 * change them, so an update rejects them instead of ignoring them.
 */
const CREATE_ONLY_FLAGS: ReadonlyArray<readonly [keyof Options, string]> = [
	["name", "--name"],
	["region", "--region"],
	["node", "--node"],
	["gpuRental", "--gpu-rental"],
	["customAppId", "--custom-app-id"],
	["nonce", "--nonce"],
	["keyProviderMode", "--key-provider-mode"],
	// --dev is *not* here: a dev box lives only in the payload, never in the
	// compose file on disk, so an update has to be able to re-add it.
	["sshPubkey", "--ssh-pubkey"],
	["fs", "--fs"],
	["skipGateway", "--skip-gateway"],
	["kms", "--kms"],
	["kmsContract", "--kms-contract"],
	["kmsContractId", "--kms-contract-id"],
	["experimentalKeyProviderType", "--experimental-key-provider-type"],
	["runner", "--runner"],
	["appCompose", "--app-compose"],
	["launchToken", "--launch-token"],
	["generateLaunchToken", "--generate-launch-token"],
];

function readScriptFile(filePath: string, missingMessage: string): string {
	if (!fs.existsSync(filePath)) {
		throw new Error(missingMessage);
	}
	return fs.readFileSync(filePath, "utf8");
}

export function assertUpdatableOptions(options: Options): void {
	const flags = CREATE_ONLY_FLAGS.filter(
		([key]) => options[key] !== undefined,
	).map(([key, flag]) =>
		key === "gpuRental" && options.gpuRental === false
			? "--no-gpu-rental"
			: flag,
	);
	if (flags.length > 0) {
		throw new Error(
			`${flags.join(", ")} cannot be changed on an existing CVM. Remove ${flags.length === 1 ? "it" : "them"} to update the CVM, or deploy a new CVM.`,
		);
	}
	if (options.clearInitScripts && options.initScript !== undefined) {
		throw new Error(
			"--clear-init-scripts cannot be combined with --init-script.",
		);
	}
}

/**
 * Flags that shape the compose. --app-compose sends a whole app compose, so
 * they would be ignored; reject them instead.
 */
const COMPOSE_SHAPING_FLAGS: ReadonlyArray<readonly [keyof Options, string]> = [
	["compose", "--compose"],
	["runner", "--runner"],
	["preLaunchScript", "--pre-launch-script"],
	["fs", "--fs"],
	["secureTime", "--secure-time"],
	["publicLogs", "--public-logs"],
	["publicSysinfo", "--public-sysinfo"],
	["publicTcbinfo", "--public-tcbinfo"],
	["eventLogVersion", "--event-log-version"],
	["ephemeralDataDisk", "--ephemeral-data-disk"],
	["gpuPolicy", "--gpu-policy"],
	["gpuPolicyFile", "--gpu-policy-file"],
	["platform", "--platform"],
	["gateway", "--gateway"],
	["experimentalKeyProviderType", "--experimental-key-provider-type"],
];

/** Reject flag combinations a new deployment cannot honor. */
export function assertCreateOptions(options: Options): void {
	for (const [key, flag] of [
		["confirmDataWipe", "--confirm-data-wipe"],
		["launchTokenHash", "--launch-token-hash"],
		["clearInitScripts", "--clear-init-scripts"],
	] as const) {
		if (options[key] !== undefined) {
			throw new Error(
				`${flag} only applies to an update of an existing CVM (--cvm-id).`,
			);
		}
	}
	if (options.appCompose === undefined) return;
	const flags = COMPOSE_SHAPING_FLAGS.filter(
		([key]) => options[key] !== undefined,
	).map(([, flag]) => flag);
	if (options.noPreLaunchScript) flags.push("--no-pre-launch-script");
	if (flags.length > 0) {
		throw new Error(
			`${flags.join(", ")} cannot be used with --app-compose. Set ${flags.length === 1 ? "it" : "them"} in the app-compose file.`,
		);
	}
}

/**
 * Compose fields set by flags; a create puts them in compose_file, an update
 * in compose. `platformFallback` is phala.toml's `platforms`, supplied only
 * on create: an update must not silently replace the CVM's list just because
 * the project file names one (same rule as the privacy keys).
 */
function composeFieldsFromOptions(
	options: Options,
	platformFallback?: string[],
): Record<string, unknown> {
	const fields: Record<string, unknown> = {};
	if (options.gateway !== undefined) {
		fields.gateway_enabled = options.gateway;
	}
	if (options.eventLogVersion !== undefined) {
		fields.event_log_version = Number(options.eventLogVersion);
	}
	const requirements: Record<string, unknown> = {};
	if (options.ephemeralDataDisk !== undefined) {
		requirements.ephemeral_data_disk = options.ephemeralDataDisk;
	}
	const gpuPolicy = gpuPolicyFromDeployFlags(options);
	if (gpuPolicy !== undefined) {
		requirements.gpu_policy = gpuPolicy;
	}
	const platforms = options.platform ?? platformFallback;
	if (platforms !== undefined) {
		// Resolve aliases and comma-separated entries here, the one place both
		// create and update build the field, so a caller skipping the schema
		// still sends full names. A repeated platform adds nothing; send each
		// once. Sort so the same set always serializes identically: canonical
		// JSON preserves array order, and dstack's guest check is
		// order-insensitive, so sorting keeps the compose hash stable
		// regardless of flag order.
		requirements.platforms = [
			...new Set(platforms.flatMap(splitPlatformFlag)),
		].sort();
	}
	if (Object.keys(requirements).length > 0) {
		fields.requirements = requirements;
	}
	return fields;
}

function parseVcpuInput(input: string): number {
	const vcpu = Number(input);
	if (!Number.isInteger(vcpu) || vcpu <= 0) {
		throw new Error(`Invalid vCPU count '${input}'. Use a positive integer.`);
	}
	return vcpu;
}

export function buildUpdatePatchBody(
	options: Options,
	composeContent: string,
	preLaunchScriptContent?: string,
	currentRunner?: string,
	currentPolicy?: GatewayPortPolicy,
): PatchCvmRequest {
	const patchBody: PatchCvmRequest = { id: options.uuid };

	if (options.noPreLaunchScript) {
		patchBody.pre_launch_script = "";
	} else if (preLaunchScriptContent) {
		patchBody.pre_launch_script = preLaunchScriptContent;
	}
	if (options.publicLogs !== undefined) {
		patchBody.public_logs = options.publicLogs;
	}
	if (options.publicSysinfo !== undefined) {
		patchBody.public_sysinfo = options.publicSysinfo;
	}
	if (options.publicTcbinfo !== undefined) {
		patchBody.public_tcbinfo = options.publicTcbinfo;
	}
	if (options.instanceType) {
		patchBody.instance_type = options.instanceType;
	}
	if (options.vcpu) {
		patchBody.vcpu = parseVcpuInput(options.vcpu);
	}
	if (options.memory) {
		// Unit conversion only: the backend matches the nearest instance spec.
		patchBody.memory = Math.round(
			parseSizeWithUnit(options.memory, "MB") / (1024 * 1024),
		);
	}
	if (options.diskSize) {
		patchBody.disk_size = parseDiskSizeInput(options.diskSize);
	}
	if (options.image) {
		patchBody.image = options.image;
	}
	const compose: ComposePatch = composeFieldsFromOptions(options);
	// The bash runner runs a script instead of Docker Compose YAML.
	if (currentRunner === "bash") {
		compose.bash_script = composeContent;
	} else {
		patchBody.docker_compose_file = composeContent;
	}
	if (options.secureTime !== undefined) {
		compose.secure_time = options.secureTime;
	}
	if (options.launchTokenHash !== undefined) {
		// An empty value removes the key: null in a merge patch.
		compose.requirements = {
			...compose.requirements,
			launch_token_hash: options.launchTokenHash || null,
		};
	}
	if (options.portPolicy) {
		if (!gatewayPolicyEquivalent(currentPolicy, options.portPolicy)) {
			compose.port_policy = options.portPolicy;
		}
		if (gatewayPortIsBlocked(options.portPolicy, GUEST_AGENT_PORT)) {
			patchBody.guest_agent_gateway_access = "closed";
		}
	}
	if (Object.keys(compose).length > 0) {
		patchBody.compose = compose;
	}
	if (options.clearInitScripts) {
		patchBody.init_scripts = [];
	} else if (options.initScript !== undefined) {
		patchBody.init_scripts = options.initScript;
	}
	if (options.confirmDataWipe) {
		patchBody.confirm_data_wipe = true;
	}
	applyForceStopOption(patchBody, options.forceStop);
	return patchBody;
}

async function getApiClient({
	context,
	apiToken,
	interactive,
}: Readonly<
	Pick<Options, "apiToken" | "interactive"> & {
		context?: Pick<CommandContext, "env" | "projectConfig" | "globalOptions">;
	}
>): Promise<CliApiClient> {
	const resolved = resolveAuthForContext(context, { apiToken });
	if (resolved.apiKey || resolved.bearerToken) {
		// Honors global --api-version via getClient (no hardcoded version).
		// OIDC: PHALA_OIDC_TOKEN -> Authorization Bearer (deploy routes only on server).
		return getClient(context, { apiToken });
	}

	if (interactive) {
		const { apiToken: promptedToken } = await inquirer.prompt([
			{
				type: "password",
				name: "apiToken",
				message: "Enter your API token:",
				validate: (input: string) =>
					input.trim() ? true : "API token is required",
			},
		]);
		return getClientWithKey(promptedToken, { baseURL: resolved.baseURL });
	}

	throw new Error(
		"Authentication required. Run 'phala login', set PHALA_CLOUD_API_KEY, or set PHALA_OIDC_TOKEN for GitHub Actions OIDC deploy.",
	);
}

async function readDockerComposeFile({
	dockerComposePath,
	interactive,
}: {
	dockerComposePath?: string;
	interactive: boolean;
}): Promise<{ content: string; filePath: string }> {
	// 1. If path is not provided and we're in interactive mode, try to detect it
	if (!dockerComposePath) {
		if (interactive) {
			const possibleFiles = ["docker-compose.yml", "docker-compose.yaml"];
			const composeFileName = detectFileInCurrentDir(
				possibleFiles,
				"Detected docker compose file: {path}",
			);
			dockerComposePath = await promptForFile(
				"Enter the path to your Docker Compose file:",
				composeFileName,
				"file",
			);
		} else {
			throw new Error(
				dedent(`
                       Docker Compose file is required.

                           Usage examples:
                           phala deploy -c docker-compose.yml
                       phala deploy --kms eth --private-key <your-private-key> --rpc-url <rpc-url> -c docker-compose.yml

                       Minimal required parameters:
                           -c, --compose <path>    Path to docker-compose.yml

                       For on-chain KMS, also provide:
                           --kms <slug>            KMS contract slug (e.g., phala, eth, fast-eth, base)
                           --private-key <key>     Private key for deployment
                           --rpc-url <url>         RPC URL for the blockchain

                               Run with --interactive for guided setup
                                   `),
			);
		}
	}

	// 2. Validate the file exists
	if (!fs.existsSync(dockerComposePath)) {
		throw new Error(`Docker compose file not found: ${dockerComposePath}`);
	}

	// 3. Read and return the file content
	return {
		content: fs.readFileSync(dockerComposePath, "utf8"),
		filePath: dockerComposePath,
	};
}

async function readAppComposeFile(appComposePath: string): Promise<string> {
	if (!fs.existsSync(appComposePath)) {
		throw new Error(`App compose file not found: ${appComposePath}`);
	}
	return fs.readFileSync(appComposePath, "utf8");
}

const OS_IMAGE_CATALOG_PAGE_SIZE = 100;

/** Every enabled OS image, walking the catalog's pages. */
async function listOsImageCatalog(
	client: CliApiClient,
): Promise<OsImageCatalogEntry[]> {
	const entries: OsImageCatalogEntry[] = [];
	for (let page = 1; ; page += 1) {
		const result = await safeGetOsImages(client, {
			page,
			page_size: OS_IMAGE_CATALOG_PAGE_SIZE,
		});
		if (!result.success) throw result.error;
		entries.push(...result.data.items);
		if (page >= result.data.pages) return entries;
	}
}

/** A state write the CLI commits only after the deployment has been applied. */
type DevOsStateChange =
	| { readonly kind: "remember"; readonly mode: DevOsMode }
	| { readonly kind: "forget" };

/**
 * Where a dev box decision came from.
 *
 * `flag` is an explicit request — `--dev`, or a create whose `--image` names a
 * dev OS image — and is always authored strictly. `carried`
 * means the CVM already had the dev box according to its record or its deployed
 * compose: the payload keeps whatever it already carries, because the user did
 * not ask for a second box this time.
 */
type DevOsOrigin = "flag" | "carried";

/** What the dev OS step decided, and what to record once it succeeded. */
interface DevOsResolution {
	/** How this deployment satisfies `--dev`, when it does. */
	readonly plan?: DevOsPlan;
	/** The state write to commit once the deployment has been applied. */
	readonly stateChange?: DevOsStateChange;
	/** Where the plan came from; decides whether authoring is strict. */
	readonly origin?: DevOsOrigin;
}

/**
 * The compose a deployment sends: the caller's payload, plus the dev box when
 * the resolved mode asks for it.
 *
 * Always the strict injector, never a marker shortcut. A request that names
 * `--dev` asks for a dev box this platform can rely on, and a compose that
 * merely carries the four markers on something else (`network_mode: host` on an
 * nginx, a `command: sleep`, a `profiles` list, a service using the dev-box
 * image without its mounts) must be reported, not accepted as if SSH were
 * already provided. `composeHasDevBoxMarkers` is the backend's SSH verdict and
 * is used for the key channel, never to skip authoring.
 *
 * Idempotent for the canonical box itself: re-running it returns the payload
 * unchanged with `added: false`.
 */
export function composeForDevOs(
	composeYaml: string,
	devOsMode: DevOsMode | undefined,
	upgrade = false,
): { compose: string; added: boolean } {
	if (devOsMode !== "dev-box") return { compose: composeYaml, added: false };
	const compose = upgrade
		? upgradeDevBoxService(composeYaml)
		: injectDevBoxService(composeYaml);
	return { compose, added: compose !== composeYaml };
}

/**
 * The CVM an update targets, in the terms the dev OS record needs.
 *
 * `vmUuid` is the key the record is stored under: the user may name the same
 * CVM as a UUID, a 40-character app id or `app_...`, and only the server can
 * tell those are one CVM, so the id is resolved before anything is recalled.
 *
 * `compose` and `sshAccessEnabled` are how a dev box the record does not know
 * about is recognised — a CVM deployed from another machine, or before this CLI
 * kept a record, still has SSH access worth keeping.
 */
export interface UpdateTarget {
	/** The identifier the caller used, normalized by `CvmIdSchema`. */
	readonly id: string;
	/** The server's canonical id for this CVM; the dev OS record key. */
	readonly vmUuid: string;
	/** The CVM as the API returned it. */
	readonly cvm: unknown;
	/** The compose the CVM currently runs, when the server returns one. */
	readonly compose?: string;
	/** The server's own verdict on whether this CVM has SSH access. */
	readonly sshAccessEnabled?: boolean;
}

function readMapping(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** The compose a CVM detail payload carries, in either shape the API allows. */
function readDeployedCompose(cvm: unknown): string | undefined {
	const composeFile = readMapping(cvm)?.compose_file;
	const record = readMapping(composeFile);
	if (record) {
		const compose = record.docker_compose_file;
		return typeof compose === "string" ? compose : undefined;
	}
	return typeof composeFile === "string" ? composeFile : undefined;
}

/**
 * Resolve the CVM an update targets, once, before the payload is built.
 *
 * Not an extra round trip: `updateCvm` needs the same record for the runner and
 * the KMS key, and used to fetch it itself.
 */
async function fetchUpdateTarget(
	client: CliApiClient,
	id: string,
): Promise<UpdateTarget> {
	// The detail omits compose_file unless asked; the update reads its runner and dev box.
	const result = await safeGetCvmInfo(client, { id, include_compose: true });
	if (!result.success) throw result.error;

	const cvm = result.data;
	const record = readMapping(cvm);
	const vmUuid = record?.vm_uuid;
	const sshAccess = record?.enabled_ssh_access;
	const resolvedUuid =
		typeof vmUuid === "string" && vmUuid.length > 0 ? vmUuid : undefined;
	if (!resolvedUuid) {
		logger.warn(
			"Phala Cloud did not return this CVM's vm_uuid, so the dev OS setting is recorded under the identifier you passed. Pass --dev on the next update if this CVM uses a dev box.",
		);
	}

	return {
		id,
		vmUuid: resolvedUuid ?? id,
		cvm,
		compose: readDeployedCompose(cvm),
		sshAccessEnabled: typeof sshAccess === "boolean" ? sshAccess : undefined,
	};
}

/**
 * How `--dev` is satisfied on an update that names no image: by the image the
 * CVM already runs. Moving a CVM to another OS image is the user's decision, so
 * an image that cannot serve `--dev` is an error naming one that can.
 */
async function devOsModeOfCurrentImage(
	loadCatalog: () => Promise<OsImageCatalogEntry[]>,
	cvm: unknown,
	upgradeDevBox: boolean | undefined,
): Promise<DevOsMode> {
	const current = imageWithoutDevBoxSupport(cvm);
	if (current === undefined) return "dev-box";
	// Below 0.6 a dev OS image ships sshd; only the certificate dev box needs more.
	if (!upgradeDevBox && runsDevOsImage(cvm)) return "dev-image";

	const suggested = resolveDevOsPlan(undefined, await loadCatalog()).image;
	throw new Error(
		`This CVM runs ${current}. A dev box needs dstack 0.6 or newer${upgradeDevBox ? "" : " (or a dev OS image)"}. Pass --image ${suggested} to move it, or --image <another> to choose.`,
	);
}

/**
 * How `--dev` is satisfied for this deployment.
 *
 * The dstack release of the requested image decides it, resolved against the OS
 * image catalog. `resolveDevOsPlan` refuses to guess, so an image the catalog
 * does not know fails here instead of deploying a CVM with the wrong SSH setup.
 * An update that names no image keeps the CVM's own.
 *
 * An update without the flag reuses the choice recorded for the CVM, and when
 * there is no record it asks the deployed compose rather than assuming SSH
 * should go away: the dev box only ever existed in a payload, never in the
 * compose file on disk, so the record can be missing for a CVM that still has
 * one.
 *
 * Records are only *planned* here; `commitDevOsState` writes them once the API
 * accepted the change, so a failed deployment leaves them untouched.
 */
async function resolveDevOsTarget(
	loadCatalog: () => Promise<OsImageCatalogEntry[]>,
	options: Options,
	target: UpdateTarget | undefined,
): Promise<DevOsResolution> {
	// A create that names a dev OS image is a dev OS deployment, flag or not:
	// the image decides, as the compose decides for a dev box.
	const createsDevOsImage =
		!target &&
		options.image !== undefined &&
		options.devOs !== true &&
		namesDevOsImage(await loadCatalog(), options.image);
	if (options.devOs === false) {
		if (createsDevOsImage) {
			throw new Error(
				`--no-dev-os cannot be used with the dev OS image "${options.image}": it ships sshd. Deploy a production image, or drop --no-dev-os.`,
			);
		}
		return target ? { stateChange: { kind: "forget" } } : {};
	}
	if (options.devOs === undefined) {
		if (createsDevOsImage) {
			return {
				plan: { mode: "dev-image", image: options.image },
				stateChange: { kind: "remember", mode: "dev-image" },
				origin: "flag",
			};
		}
		if (!target) return {};
		const recorded = recallDevOsMode(target.vmUuid);
		if (recorded !== undefined) {
			logger.info(
				`Re-using the dev OS setting recorded for this CVM (${recorded}).`,
			);
			return {
				plan: { mode: recorded, image: options.image },
				origin: "carried",
			};
		}
		if (target.compose !== undefined) {
			if (!composeHasDevBoxMarkers(target.compose)) return {};
			logger.info(
				"The deployed compose carries a dev box; keeping it on this update.",
			);
			return {
				plan: { mode: "dev-box", image: options.image },
				stateChange: { kind: "remember", mode: "dev-box" },
				origin: "carried",
			};
		}
		if (target.sshAccessEnabled === true) {
			// Unknown is not "off": the CVM has SSH access and the server did not
			// say how, so sending a compose without a dev box could remove it.
			throw new Error(
				"This CVM has SSH access and Phala Cloud did not return its compose, so the CLI cannot tell whether that comes from a dev box. Pass --dev to keep the dev box, or --no-dev-os to drop it, then retry the update.",
			);
		}
		return {};
	}
	const plan: DevOsPlan =
		target && options.image === undefined
			? {
					mode: await devOsModeOfCurrentImage(
						loadCatalog,
						target.cvm,
						options.upgradeDevBox,
					),
				}
			: resolveDevOsPlan(options.image, await loadCatalog());
	return {
		plan,
		stateChange: { kind: "remember", mode: plan.mode },
		origin: "flag",
	};
}

/**
 * Write a dev OS state change once the deployment that decided it succeeded.
 *
 * The record is keyed by the server's `vm_uuid`: a create and an update can only
 * agree on that id, whatever form the caller used.
 */
function commitDevOsState(
	vmUuid: string | undefined,
	change: DevOsStateChange | undefined,
): void {
	if (!change) return;
	if (!vmUuid) {
		if (change.kind === "remember") {
			logger.warn(
				"Could not record the dev OS setting: the API did not return the CVM's vm_uuid. Pass --dev on the next update.",
			);
		}
		return;
	}
	if (change.kind === "remember") {
		rememberDevOsMode(vmUuid, change.mode);
	} else {
		forgetDevOsMode(vmUuid);
	}
}

const validatePrivateKey = async (
	options: Options,
	chainId: string | number | undefined,
): Promise<string | undefined> => {
	// 1. Get private key from options or environment
	let privateKey = options.privateKey || process.env.PRIVATE_KEY;

	// 2. Handle on-chain KMS related validations
	// If chainId is present, we will perform on-chain operations and require a private key.
	if (chainId) {
		if (!options.privateKey) {
			if (options.interactive) {
				const result = await inquirer.prompt([
					{
						type: "password",
						name: "privateKey",
						message: "Enter your private key:",
						validate: (input: string) =>
							input.trim() ? true : "Private key is required",
					},
				]);
				privateKey = result.privateKey;
			} else {
				throw new Error(
					"When using on-chain KMS, either --private-key (or PRIVATE_KEY env) must be provided",
				);
			}
		}
	}
	return privateKey;
};

const KMS_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function resolveKmsSelection(options: Options): {
	kmsSlug: string | undefined;
	explicitKms: boolean;
} {
	if (options.kms === undefined) {
		if (options.kmsContract || options.kmsContractId) {
			return { kmsSlug: undefined, explicitKms: false };
		}
		return { kmsSlug: "phala", explicitKms: false };
	}
	const raw = options.kms.trim().toLowerCase();
	if (!raw || !KMS_SLUG_PATTERN.test(raw)) {
		throw new Error(`Invalid KMS contract slug: "${options.kms}"`);
	}
	if (raw === "ethereum") {
		logger.warn("'--kms ethereum' is deprecated; use '--kms eth' instead.");
		return { kmsSlug: "eth", explicitKms: true };
	}
	return { kmsSlug: raw, explicitKms: true };
}

const validateName = async (options: Options): Promise<string | undefined> => {
	let name = options.name;

	// If name was explicitly provided via --name flag, validate it strictly
	if (options.name) {
		if (!isValidHostname(options.name)) {
			throw new Error(
				`Invalid CVM name: "${options.name}". Name must be 5-63 characters, start with letter, and contain only letters/numbers/hyphens.`,
			);
		}
		return options.name;
	}

	// If no name provided, use directory name with auto-conversion
	const folderName = path.basename(process.cwd());
	const convertedName = convertToHostname(folderName);

	if (!options.interactive) {
		// Non-interactive mode: use converted directory name
		name = convertedName;
	} else {
		// Interactive mode: prompt with converted name as default
		const result = await inquirer.prompt([
			{
				type: "input",
				name: "name",
				message: "Enter a name for the CVM:",
				default: convertedName,
				validate: (input) => {
					if (!input.trim()) return "CVM name is required";
					if (!isValidHostname(input.trim())) {
						return "Name must be 5-63 characters, start with letter, and contain only letters/numbers/hyphens";
					}
					return true;
				},
			},
		]);
		name = result.name;
	}

	return name;
};

const resolveEnvVars = async (
	options: Options,
): Promise<EnvVar[] | undefined> => {
	const envs: EnvVar[] = [];

	// 1. Handle deprecated --env-file (backward compatibility)
	if (options.envFile && typeof options.envFile === "string") {
		logger.warn(
			"--env-file is deprecated. Use -e <file> or -e KEY=VALUE instead.",
		);
		try {
			const envContent = fs.readFileSync(options.envFile, { encoding: "utf8" });
			envs.push(...parseEnvVars(envContent));
		} catch (error) {
			throw new Error(
				`Error reading environment file ${options.envFile}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	// 2. Handle new -e parameter (supports both files and KEY=VALUE)
	if (options.env && options.env.length > 0) {
		const parsed = parseEnvInputs(options.env);

		// Load files first (in order)
		for (const filePath of parsed.files) {
			const resolvedPath = path.resolve(process.cwd(), filePath);
			if (!fs.existsSync(resolvedPath)) {
				throw new Error(`Environment file not found: ${filePath}`);
			}
			try {
				const envContent = fs.readFileSync(resolvedPath, { encoding: "utf8" });
				envs.push(...parseEnvVars(envContent));
			} catch (error) {
				throw new Error(
					`Error reading environment file ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}

		// Add KEY=VALUE pairs (later values override earlier)
		envs.push(...parsed.keyValues);
	}

	// 3. Interactive mode: prompt if no env inputs provided
	if (
		options.interactive &&
		envs.length === 0 &&
		!options.env &&
		!options.envFile
	) {
		const { envPath } = await inquirer.prompt([
			{
				type: "input",
				name: "envPath",
				message:
					"Enter the path to your environment file (leave empty to skip):",
				default: "",
				validate: (input: string) => {
					if (!input || input.trim() === "") {
						return true;
					}
					const filePath = path.resolve(process.cwd(), input);
					if (!fs.existsSync(filePath)) {
						return `File not found at ${filePath}`;
					}
					return true;
				},
			},
		]);

		if (envPath.trim()) {
			const resolvedPath = path.resolve(process.cwd(), envPath.trim());
			const envContent = fs.readFileSync(resolvedPath, { encoding: "utf8" });
			envs.push(...parseEnvVars(envContent));
		}
	}

	// 4. Return deduplicated envs (later values override earlier)
	if (envs.length === 0) {
		return undefined;
	}

	return dedupeEnvVars(envs);
};

/**
 * Where the SSH credentials of a deployment come from.
 *
 * Legacy dev-box and pre-0.6 images keep their existing key channels. The
 * certificate dev box uses only registered keys authorized for the CVM.
 */
export type SshKeyChannel =
	"dev-image" | "dev-box" | "certificate-dev-box" | "none";

/**
 * Decide the key channel from the payload that will actually be sent.
 *
 * The deploy-only certificate channel is reserved for the canonical
 * certificate template authored by this CLI. Other marked dev-box services,
 * including custom services with a CA setting, keep their existing channel.
 * `--app-compose` payloads are inspected without changing the document.
 */
export function resolveSshKeyChannel(
	devOsMode: DevOsMode | undefined,
	payload: string,
): SshKeyChannel {
	if (devOsMode === "dev-image") return "dev-image";
	if (composeHasCanonicalCertificateDevBox(payload)) {
		return "certificate-dev-box";
	}
	if (devOsMode === "dev-box" || composeHasDevBoxMarkers(payload)) {
		return "dev-box";
	}
	return "none";
}

/**
 * Read the legacy SSH public key that goes into `DSTACK_AUTHORIZED_KEYS`.
 *
 * This environment path remains for pre-0.6 dev images and legacy dev boxes.
 * Certificate-only dev boxes never receive a key through environment and
 * require registered keys authorized for the CVM.
 *
 * @param channel - where this deployment's SSH keys come from, as decided by
 * the final compose rather than the flag
 */
export const readSshPubkey = async (
	options: Options,
	channel: SshKeyChannel = "none",
): Promise<string | undefined> => {
	let sshPubkeyPath = options.sshPubkey;

	if (options.sshPubkey) {
		logger.warn(
			"--ssh-pubkey is deprecated. Register the key with `phala ssh-keys add` and manage per-CVM access with `phala ssh-keys grant`. Provision already authorizes all of your account keys by default, so this flag is usually unnecessary.",
		);
	}

	if (channel === "certificate-dev-box") {
		if (options.sshPubkey) {
			throw new Error(
				"Certificate-only SSH cannot use --ssh-pubkey. Register an SSH key with `phala ssh-keys add`; certificate issuance uses a registered key authorized for this CVM.",
			);
		}
		return undefined;
	}

	// --no-dev-os: never inject SSH key
	if (options.devOs === false) {
		return undefined;
	}

	if (!options.sshPubkey && channel !== "dev-image") {
		return undefined;
	}

	// If not specified, search for default public keys (similar to ssh command)
	if (!sshPubkeyPath) {
		const homeDir = os.homedir();
		const defaultPubKeys = [
			path.join(homeDir, ".ssh", "id_rsa.pub"),
			path.join(homeDir, ".ssh", "id_ed25519.pub"),
			path.join(homeDir, ".ssh", "id_ecdsa.pub"),
			path.join(homeDir, ".ssh", "id_dsa.pub"),
		];

		for (const key of defaultPubKeys) {
			if (fs.existsSync(key)) {
				sshPubkeyPath = key;
				break;
			}
		}

		if (!sshPubkeyPath) {
			throw new Error(
				dedent(`
					SSH public key is required for a dev OS image but not found.

					Searched for:
					  - ~/.ssh/id_rsa.pub
					  - ~/.ssh/id_ed25519.pub
					  - ~/.ssh/id_ecdsa.pub
					  - ~/.ssh/id_dsa.pub

					Please either:
					  1. Create an SSH key pair: ssh-keygen -t rsa
					  2. Specify a different key file: --ssh-pubkey <path>
				`),
			);
		}
	} else {
		// Expand ~ to home directory
		if (sshPubkeyPath.startsWith("~")) {
			sshPubkeyPath = path.join(os.homedir(), sshPubkeyPath.slice(1));
		}

		// Verify key file exists
		if (!fs.existsSync(sshPubkeyPath)) {
			throw new Error(`SSH public key file not found: ${sshPubkeyPath}`);
		}
	}

	// Read the public key file
	try {
		const pubkey = fs.readFileSync(sshPubkeyPath, "utf8").trim();
		logger.info(`Using SSH public key from ${sshPubkeyPath}`);
		return pubkey;
	} catch (error) {
		throw new Error(
			`Failed to read SSH public key from ${sshPubkeyPath}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
};

/**
 * Require at least one key that the certificate service can authorize.
 * New CVMs use the account's registered keys; updates must already have a key
 * authorized for that CVM.
 */
async function requireCertificateDevBoxKey(
	client: CliApiClient,
	channel: SshKeyChannel,
	cvmId: string | undefined,
): Promise<void> {
	if (channel !== "certificate-dev-box") return;

	if (cvmId) {
		const result = await safeGetCvmSshKeys(client, { id: cvmId });
		if (!result.success) throw result.error.cause ?? result.error;
		if (result.data.keys.length === 0) {
			throw new Error(
				"This certificate-only dev box has no authorized SSH keys. Register a key with `phala ssh-keys add` and authorize it with `phala ssh-keys grant` before deploying.",
			);
		}
		return;
	}

	const result = await safeListSshKeys(client);
	if (!result.success) {
		// The `phala login` key never carries account SSH key scopes.
		if (normalizeCliError(result.error).httpStatus !== 403) {
			throw result.error.cause ?? result.error;
		}
		logger.warn(
			"Could not check the account's SSH keys with this API key. The dev box accepts certificates for keys registered on the account; if there is none, add one in the web console.",
		);
		return;
	}
	if (result.data.length === 0) {
		throw new Error(
			"This account has no registered SSH keys to authorize for certificate issuance. Add a key with `phala ssh-keys add` before deploying the certificate-only dev box.",
		);
	}
}

/**
 * Point out that a legacy dev-box deployment with no account SSH key and no
 * `--ssh-pubkey` may leave the CVM without a usable login key.
 *
 * This is a hint, never a failure: keys added later reach the CVM on its next
 * boot.
 */
async function warnWhenAccountHasNoSshKeys(
	client: CliApiClient,
): Promise<void> {
	const result = await safeListSshKeys(client);
	if (!result.success || result.data.length > 0) return;
	logger.warn(
		"This account has no SSH keys. The dev box authorizes your account keys into the CVM, so add one with `phala ssh-keys add` and restart the CVM, or no SSH login will succeed.",
	);
}

/** How to sign in to a dev box that trusts the caller's own CA. */
function logSshCaNextSteps(appId: unknown): void {
	const id = typeof appId === "string" && appId ? appId : "<app_id>";
	logger.info(
		`Sign a key with your CA: ssh-keygen -s <ca-private-key> -I <identity> -n ${id} -V +1h <key>.pub`,
	);
	logger.info(`Then connect: phala ssh ${id} -- -i <key> (or use plain ssh).`);
}

const validateCpuMemoryDiskSize = async (options: Options) => {
	let vcpu = DEFAULT_VCPU;
	if (options.vcpu) {
		try {
			vcpu = Number(options.vcpu);
		} catch (error) {
			throw new Error(
				`Invalid vCPU format '${options.vcpu}'. Using default: ${DEFAULT_VCPU}`,
			);
		}
	}

	let memoryMB = DEFAULT_MEMORY;
	if (options.memory) {
		try {
			memoryMB = parseMemoryInput(options.memory);
		} catch (error) {
			throw new Error(
				`Invalid memory format '${options.memory}'. Using default: ${DEFAULT_MEMORY}MB`,
			);
		}
	}

	let diskSizeGB = DEFAULT_DISK_SIZE;
	if (options.diskSize) {
		try {
			diskSizeGB = parseDiskSizeInput(options.diskSize);
		} catch (error) {
			throw new Error(
				`Invalid disk size format '${options.diskSize}'. Using default: ${DEFAULT_DISK_SIZE}GB`,
			);
		}
	}

	return {
		vcpu,
		memoryMB,
		diskSizeGB,
	};
};

interface PrivacySettings {
	publicLogs: boolean;
	publicSysinfo: boolean;
	publicTcbinfo: boolean;
	secureTime: boolean;
	listed: boolean;
}

/**
 * Resolve privacy settings with priority: CLI flags > phala.toml > CLI defaults
 */
const resolvePrivacySettings = (
	options: Options,
	projectConfig?: PrivacyConfig,
): PrivacySettings => {
	return {
		publicLogs: options.publicLogs ?? projectConfig?.public_logs ?? true,
		publicSysinfo:
			options.publicSysinfo ?? projectConfig?.public_sysinfo ?? true,
		publicTcbinfo:
			options.publicTcbinfo ?? projectConfig?.public_tcbinfo ?? true,
		secureTime: options.secureTime ?? projectConfig?.secure_time ?? false,
		listed: options.listed ?? projectConfig?.listed ?? false,
	};
};

function buildComposeFile(
	options: Options,
	composeContent: string,
	envs: EnvVar[],
	privacySettings: PrivacySettings,
	preLaunchScriptContent?: string,
	platformFallback?: string[],
): Record<string, unknown> {
	const composeFile: Record<string, unknown> = {
		name: "", // Required by backend schema, defaults to empty string
		allowed_envs: envs?.map((e) => e.key) || [],
		public_logs: privacySettings.publicLogs,
		public_sysinfo: privacySettings.publicSysinfo,
		public_tcbinfo: privacySettings.publicTcbinfo,
		secure_time: privacySettings.secureTime,
		...composeFieldsFromOptions(options, platformFallback),
		...(options.portPolicy ? { port_policy: options.portPolicy } : {}),
	};
	// The bash runner runs a script instead of Docker Compose YAML.
	if (options.runner === "bash") {
		composeFile.bash_script = composeContent;
	} else {
		composeFile.docker_compose_file = composeContent;
	}
	if (options.runner) {
		composeFile.runner = options.runner;
	}

	if (options.noPreLaunchScript) {
		composeFile.pre_launch_script = "";
	} else if (preLaunchScriptContent) {
		composeFile.pre_launch_script = preLaunchScriptContent;
	}

	if (options.fs) {
		composeFile.storage_fs = options.fs;
	}

	if (options.experimentalKeyProviderType) {
		composeFile.key_provider = options.experimentalKeyProviderType;
	}
	return composeFile;
}

/**
 * Build provision payload from options
 * All parameters are optional - backend will auto-match resources
 * @param preResolvedKmsSelection - Optional pre-resolved KMS selection to avoid duplicate calls/warnings
 * @param devOsMode - How `--dev` was resolved against the OS image catalog;
 *   undefined when the flag is absent. Required for the flag, because
 *   `prefer_dev` must be false when the dev box already carries SSH.
 */
export const buildProvisionPayload = (
	options: Options,
	name: string,
	dockerComposeYml: string,
	envs: EnvVar[],
	privacySettings: PrivacySettings,
	preResolvedKmsSelection?: {
		kmsSlug: string | undefined;
		explicitKms?: boolean;
	},
	preLaunchScriptContent?: string,
	devOsMode?: DevOsMode,
	platformFallback?: string[],
) => {
	const payload: ProvisionCvmRequest = options.appCompose
		? // The file is the whole app compose; the API parses it.
			{
				name,
				compose_file_raw: dockerComposeYml,
				listed: privacySettings.listed,
			}
		: {
				name,
				compose_file: buildComposeFile(
					options,
					dockerComposeYml,
					envs,
					privacySettings,
					preLaunchScriptContent,
					platformFallback,
				),
				listed: privacySettings.listed,
			};

	if (gatewayPortIsBlocked(options.portPolicy, GUEST_AGENT_PORT)) {
		payload.guest_agent_gateway_access = "closed";
	}
	if (options.initScript !== undefined && options.initScript.length > 0) {
		payload.init_scripts = options.initScript;
	}
	if (options.launchToken !== undefined) {
		payload.launch_token = options.launchToken;
	}
	if (options.generateLaunchToken !== undefined) {
		payload.generate_launch_token = options.generateLaunchToken;
	}

	const { kmsSlug } = preResolvedKmsSelection ?? resolveKmsSelection(options);

	// Only add user-specified parameters - let backend auto-match the rest
	if (options.instanceType) {
		payload.instance_type = options.instanceType;
	}
	if (options.gpuRental === true) {
		payload.gpu_rental = {};
	}

	if (options.vcpu) {
		payload.vcpu = Number(options.vcpu);
	}

	if (options.memory) {
		payload.memory = parseMemoryInput(options.memory);
	}

	if (options.diskSize) {
		payload.disk_size = parseDiskSizeInput(options.diskSize);
	}

	if (options.node) {
		payload.node = options.node;
	}

	if (options.region) {
		payload.region = options.region;
	}

	if (options.image) {
		payload.image = options.image;
	}

	// Set kms contract slug when resolved; omit it when targeting by --kms-contract / --kms-contract-id without --kms
	if (kmsSlug !== undefined) {
		payload.kms = kmsSlug;
	}
	if (options.kmsContract) {
		payload.kms_contract = options.kmsContract;
	}
	if (options.kmsContractId) {
		payload.kms_contract_id = options.kmsContractId;
	}
	if (options.keyProviderMode) {
		payload.key_provider_mode = options.keyProviderMode;
	}
	if (options.skipGateway === true) {
		payload.skip_gateway = true;
	}

	// Set prefer_dev from --dev / --no-dev-os, and ask for a production image
	// when the user names none. The API treats an omitted prefer_dev with no
	// image as "prefer a development image", so the CLI states the preference
	// itself; the web console does the same.
	// - On-chain KMS always sends false: dev images may not be
	//   available there.
	// - With --image the preference is not needed (the API ignores it for a named
	//   image), so it stays omitted except for the cases above.
	// - dstack 0.6+ has no dev image at all: there `--dev` injected the
	//   dev-box service into the compose, so the release image is the right one
	//   and prefer_dev must stay false.
	const isOnchainKms = kmsSlug !== undefined ? kmsSlug !== "phala" : true;
	if (options.devOs !== undefined) {
		payload.prefer_dev = devOsMode === "dev-image";
	} else if (isOnchainKms || !options.image) {
		payload.prefer_dev = false;
	}

	// Add custom app_id if specified
	if (options.customAppId) {
		payload.app_id = options.customAppId;

		// For PHALA KMS, nonce is required with custom app_id
		if (kmsSlug === "phala") {
			if (!options.nonce) {
				throw new Error(
					"--nonce is required when using --custom-app-id with PHALA KMS.",
				);
			}
			const nonceNum = Number(options.nonce);
			if (Number.isNaN(nonceNum)) {
				throw new Error(
					`Invalid nonce value: "${options.nonce}". Nonce must be a valid number.`,
				);
			}
			payload.nonce = nonceNum;
		}
	}

	// Validate nonce is not used alone
	if (options.nonce && !options.customAppId) {
		throw new Error("--nonce requires --custom-app-id to be specified.");
	}

	return payload;
};

/**
 * Report the MrConfigV3 measurement dstack will enforce at boot.
 *
 * The document binds a random per-instance `instance_id` that the VMM only
 * mints when the VM first starts, so right after provision the id is not yet
 * knowable — in that case report the document inputs instead of a value that
 * would be wrong. See `dstack/vmm/src/app/mr_config.rs`.
 */
const reportMrConfigV3 = (input: MrConfigV3Input, mayHaveGpus: boolean) => {
	if (!input.compose_hash) return;

	if (input.instance_id) {
		const document = buildMrConfigV3Document(input);
		logger.info(`mr_config_id (v3): ${getMrConfigIdV3(document)}`);
		logger.info(
			`mr_config document: ${canonicalizeMrConfigV3Document(document)}`,
		);
		return;
	}

	logger.info("mr_config_id (v3): finalized on first boot (instance_id)");
	logger.info(`  compose_hash:    ${input.compose_hash}`);
	logger.info(`  app_id:          ${input.app_id || "(not assigned)"}`);
	logger.info(`  key_provider:    ${input.key_provider}`);
	logger.info(`  key_provider_id: ${input.key_provider_id || "(none)"}`);
	if (mayHaveGpus) {
		logger.info("  gpu_policy_hash: bound at boot when the node attaches GPUs");
	}
};

/**
 * Explain a "no matching node" failure that follows from asking for a
 * production OS image by default.
 *
 * The CLI sends `prefer_dev: false` when the user names no image. The API
 * reports a node with no production image as the generic "no resources
 * available" error (ERR-02-002), the same error as a capacity shortage, so
 * the hint only says what the CLI asked for and how to ask for a development
 * image; it does not claim to know the cause. The CLI never falls back to a
 * dev image on its own.
 */
export function addNoProductionImageHint(
	error: unknown,
	payload: { image?: string; prefer_dev?: unknown },
): unknown {
	if (payload.image || payload.prefer_dev !== false) return error;
	if (!(error instanceof Error)) return error;
	const { errorCode, structuredDetails } = error as {
		errorCode?: string;
		structuredDetails?: Array<{ field?: string }>;
	};
	if (errorCode !== "ERR-02-002") return error;
	if (!structuredDetails?.some((detail) => detail.field === "prefer_dev")) {
		return error;
	}
	Object.defineProperty(error, "message", {
		value: `${error.message}\nNo image was named, so the CLI asked for a production OS image. If the node and KMS you want offer only development images, name one with --image (run \`phala os-images\` to list the images).`,
		configurable: true,
		writable: true,
	});
	return error;
}

function readFinalityAcceptance(
	correlationId: string | undefined,
	progress: CvmFinalityWait | null | undefined,
) {
	if (!correlationId || progress?.correlation_id !== correlationId) return;
	return { correlation_id: correlationId, finality_wait: progress };
}

function deployProgress(stderr: NodeJS.WriteStream) {
	return (message: string) => {
		stderr.write(`${message}\n`);
	};
}

const GPU_RENTAL_POLL_INTERVAL_MS = 5000;
const GPU_RENTAL_PAYMENT_STATUS_GUIDANCE =
	"GPU rental payment is not yet confirmed. Use the original payment link to check the order status before deploying or paying again.";

async function waitForGpuRentalPayment(
	client: CliApiClient,
	payment: GpuRentalPaymentRequired,
	onProgress: (message: string) => void,
): Promise<GpuRentalStageStatus & { order_id: string }> {
	onProgress(`Complete payment for this GPU rental: ${payment.payment_url}`);
	const deadline = Date.parse(payment.expires_at);
	const requestTimeout = Math.min(
		GPU_RENTAL_POLL_INTERVAL_MS,
		Math.max(
			1,
			Math.floor(client.config.timeout ?? DEFAULT_TIMEOUT_SECONDS * 1000),
		),
	);

	async function poll(timeout: number) {
		const signal = AbortSignal.timeout(timeout);
		let result: GpuRentalStageStatus;
		try {
			result = await getGpuRentalStageStatus(client, payment.poll_url, {
				signal,
			});
		} catch (error) {
			if (
				signal.aborted ||
				(error instanceof PhalaCloudError &&
					(error.status === 0 ||
						error.status === 408 ||
						error.status === 429 ||
						error.status >= 500))
			)
				return;
			onProgress(GPU_RENTAL_PAYMENT_STATUS_GUIDANCE);
			throw error;
		}
		switch (result.status) {
			case "staged":
				return;
			case "expired":
				throw new Error("The GPU rental payment stage expired.");
			case "cancelled":
				throw new Error("The GPU rental order was cancelled.");
			default:
				if (!result.order_id) {
					throw new Error(
						"The payment status did not include a GPU rental order ID.",
					);
				}
				return { ...result, order_id: result.order_id };
		}
	}

	for (
		let remaining = deadline - Date.now();
		remaining > 0;
		remaining = deadline - Date.now()
	) {
		const order = await poll(Math.min(requestTimeout, remaining));
		if (order) return order;
		const delay = Math.min(GPU_RENTAL_POLL_INTERVAL_MS, deadline - Date.now());
		if (delay > 0) await sleep(delay);
	}

	// Payment may have cleared between the last poll and checkout expiry.
	const order = await poll(requestTimeout);
	if (order) return order;
	throw new Error(GPU_RENTAL_PAYMENT_STATUS_GUIDANCE);
}

type PlacedGpuRentalOrder =
	CreatedGpuRentalOrder | (GpuRentalStageStatus & { order_id: string });

function printGpuRentalOrder(
	stdout: NodeJS.WriteStream,
	options: Options,
	name: string,
	order: PlacedGpuRentalOrder,
	registration?: DeployAppAuth,
): void {
	if (options.json !== false) {
		stdout.write(
			`${JSON.stringify(
				{
					success: true,
					deployment_name: name,
					...order,
					...(registration
						? {
								transaction_hash: registration.transactionHash,
								app_contract_address: registration.appAuthAddress,
							}
						: {}),
					...composeFileUpdatedField(options),
				},
				null,
				2,
			)}\n`,
		);
		return;
	}
	stdout.write(
		`GPU rental order submitted.\n\nOrder ID: ${order.order_id}\nName: ${name}\nStatus: ${order.status}\n`,
	);
	if ("requested_start_time" in order && order.requested_start_time) {
		stdout.write(`Requested start time: ${order.requested_start_time}\n`);
	}
	if ("launch_token" in order && order.launch_token) {
		stdout.write(
			`Launch token: ${order.launch_token}\nThis is the only time the launch token is shown. Store it.\n`,
		);
	}
}

/** Exit code of `phala deploy --json` when a GPU rental order awaits payment. */
const GPU_RENTAL_PAYMENT_REQUIRED_EXIT_CODE = 3;

/** The only stage status path the CLI hands out, as the SDK poller accepts it. */
const GPU_RENTAL_STAGE_STATUS_PATH =
	/^\/api\/v1\/gpu-rental\/stages\/[A-Za-z0-9_-]+\/status$/;

/**
 * JSON output for a GPU rental order that needs payment first. The stage
 * status URL carries the same token as the payment link and needs no
 * credentials; the order list shows the order once it is paid.
 */
function printGpuRentalPaymentRequired(
	stdout: NodeJS.WriteStream,
	client: CliApiClient,
	options: Options,
	name: string,
	payment: GpuRentalPaymentRequired,
	registration: DeployAppAuth | undefined,
	checkOrdersCommand: string,
): void {
	const { baseURL } = client.config;
	stdout.write(
		`${JSON.stringify(
			{
				success: false,
				error_code: payment.error_code,
				message:
					"Pay with payment_url to place the GPU rental order. Nothing is ordered until it is paid.",
				deployment_name: name,
				status: "staged",
				stage_id: payment.stage_id,
				payment_url: payment.payment_url,
				expires_at: payment.expires_at,
				amount: payment.amount,
				currency: payment.currency,
				breakdown: payment.breakdown,
				...(baseURL && GPU_RENTAL_STAGE_STATUS_PATH.test(payment.poll_url)
					? {
							stage_status_url: new URL(
								payment.poll_url,
								new URL(baseURL).origin,
							).href,
						}
					: {}),
				check_orders_command: checkOrdersCommand,
				...(registration
					? {
							transaction_hash: registration.transactionHash,
							app_contract_address: registration.appAuthAddress,
						}
					: {}),
				...composeFileUpdatedField(options),
			},
			null,
			2,
		)}\n`,
	);
}

/**
 * Report a placed GPU rental order and return. An operator provisions it, so
 * the CLI does not wait for its CVM.
 */
function reportGpuRentalOrder(
	context: CommandContext,
	options: Options,
	name: string,
	order: PlacedGpuRentalOrder,
	registration: DeployAppAuth | undefined,
): { vmUuid: undefined } {
	const onProgress = deployProgress(context.stderr);
	if (options.wait) {
		onProgress(
			"--wait is not supported for GPU rental orders: the CVM is created when an operator provisions the order.",
		);
	}
	onProgress(
		`GPU rental order ${order.order_id} submitted. An operator will provision it. Check it later with: ${gpuRentalOrdersCommand(
			resolveAuthForContext(context, { apiToken: options.apiToken }),
			`/gpu-rental/orders/${order.order_id}`,
		)}`,
	);
	printGpuRentalOrder(context.stdout, options, name, order, registration);
	return { vmUuid: undefined };
}

const deployNewCvm = async (
	validatedOptions: Options,
	docker_compose_yml: string,
	envs: EnvVar[],
	client: CliApiClient,
	composeFilePath: string | undefined,
	projectConfig: PrivacyConfig | undefined,
	preLaunchScriptContent: string | undefined,
	devOsMode: DevOsMode | undefined,
	sshKeyChannel: SshKeyChannel,
	context: CommandContext,
) => {
	const { stdout, stderr } = context;
	const onProgress = deployProgress(stderr);
	// Resolve KMS selection once at the start to avoid duplicate calls and warnings
	const kmsSelection = resolveKmsSelection(validatedOptions);

	const name = await validateName(validatedOptions);

	// Read SSH public key and add to environment variables
	const sshPubkey = await readSshPubkey(validatedOptions, sshKeyChannel);
	const usesDevBox = sshKeyChannel === "dev-box";
	const envsWithSshKey = [...(envs || [])];
	if (sshPubkey) {
		envsWithSshKey.push({
			key: "DSTACK_AUTHORIZED_KEYS",
			value: sshPubkey,
		});
	}
	if (usesDevBox) {
		if (sshPubkey) {
			logger.warn(
				"The key from --ssh-pubkey is frozen into DSTACK_AUTHORIZED_KEYS at deploy time. Revoking it with `phala ssh-keys revoke` does not remove it from the dev-box container; restart with a compose that drops the variable for that.",
			);
		} else {
			await warnWhenAccountHasNoSshKeys(client);
		}
	}

	// Resolve privacy settings based on options, phala.toml, and dev mode
	const privacySettings = resolvePrivacySettings(
		validatedOptions,
		projectConfig,
	);

	const gpuRental = await resolveGpuRental(
		client,
		validatedOptions,
		onProgress,
	);
	const payload = buildProvisionPayload(
		{ ...validatedOptions, gpuRental },
		name,
		docker_compose_yml,
		envsWithSshKey,
		privacySettings,
		kmsSelection,
		preLaunchScriptContent,
		devOsMode,
		projectConfig?.platforms,
	);

	logger.info(`Provisioning CVM ${name}...`);

	// Provision - backend will auto-match resources
	const provision_result = await safeProvisionCvm(client, payload);
	if (!provision_result.success) {
		const error =
			gpuRental && validatedOptions.gpuRental === undefined
				? addGpuRentalPermissionHint(provision_result.error)
				: provision_result.error;
		throw addNoProductionImageHint(error, payload);
	}
	const app = provision_result.data;
	if (app.gpu_rental_quote) {
		onProgress(describeGpuRentalQuote(app.gpu_rental_quote));
		if (!(await confirmGpuRentalOrder(context, validatedOptions))) {
			stderr.write("GPU rental order cancelled; nothing was charged.\n");
			return { vmUuid: undefined, exitCode: 1 };
		}
	}
	let commit_result;
	let registration: DeployAppAuth | undefined;

	const provisionKmsInfo = app.kms_info;

	const needsOnchainKms =
		!app.app_id &&
		!!provisionKmsInfo?.chain_id &&
		!!provisionKmsInfo?.kms_contract_address;

	if (needsOnchainKms) {
		if (validatedOptions.customAppId) {
			throw new Error(
				`Phala Cloud did not return the existing app ${validatedOptions.customAppId}. No new contract was registered.`,
			);
		}
		const chain = SUPPORTED_CHAINS[provisionKmsInfo.chain_id];
		if (!chain) {
			throw new Error(
				`KMS chain ID ${provisionKmsInfo.chain_id} is not supported by this CLI build.`,
			);
		}
		if (!app.device_id) {
			throw new Error(
				"The provision response did not include the device ID required to register the app on-chain.",
			);
		}
		if (!provisionKmsInfo?.kms_contract_address) {
			throw new Error(
				"KMS contract address is missing from provision response. Please retry or contact support.",
			);
		}

		assertNoConflictingSigningFlags({
			useCloudAa: validatedOptions.useCloudAa,
			privateKey: validatedOptions.privateKey || process.env.PRIVATE_KEY,
		});

		let aaOpId: string | undefined;
		if (validatedOptions.useCloudAa) {
			const kmsSlug = provisionKmsInfo.slug || provisionKmsInfo.id;
			const cloudAaResult = await deployAppViaCloudAa(client, {
				chainId: provisionKmsInfo.chain_id,
				kmsSlug: String(kmsSlug),
				deviceId: app.device_id,
				composeHash: app.compose_hash,
				maxGasUsd: validatedOptions.maxGasUsd,
				onProgress,
				stderr: context.stderr,
			});
			aaOpId = cloudAaResult.opId;
			registration = {
				appId: cloudAaResult.appId,
				appAuthAddress: cloudAaResult.appAuthAddress,
				deployer: cloudAaResult.deployer,
				transactionHash: cloudAaResult.transactionHash,
			};
		} else {
			// Validate private key for on-chain KMS
			const privateKey = await validatePrivateKey(
				validatedOptions,
				provisionKmsInfo.chain_id,
			);

			onProgress(
				"Registering the app on-chain. Canceling the deployment later will not undo this transaction.",
			);
			const deploy_result = await safeDeployAppAuth(
				{
					chain,
					rpcUrl: validatedOptions.rpcUrl,
					kmsContractAddress: provisionKmsInfo.kms_contract_address,
					privateKey: privateKey as `0x${string}`,
					deviceId: app.device_id,
					composeHash: app.compose_hash,
				},
				{ schema: DeployAppAuthSchema },
			);

			if (!deploy_result.success) {
				const failure = deploy_result as { error?: unknown };
				throw failure.error ?? new Error("Deployment contract failed");
			}

			registration = deploy_result.data;
		}
		const kmsRef =
			provisionKmsInfo.slug || kmsSelection.kmsSlug || provisionKmsInfo.id;
		let submission: "not_submitted" | "unknown" = "not_submitted";
		try {
			let encryptedEnv: string | undefined;
			if (envsWithSshKey.length > 0) {
				const response = await getNewContractEnvPubkey(
					client,
					registration,
					{
						reference: kmsRef,
						chainId: provisionKmsInfo.chain_id,
						finalityEtaSeconds: provisionKmsInfo.finality_eta_seconds,
						blockTag: provisionKmsInfo.block_tag,
					},
					onProgress,
				);
				const pubkey = verifyAndExtractEnvEncryptPubkey(
					response,
					registration.appId,
					provisionKmsInfo.k256_pubkey,
				);
				encryptedEnv = await encryptEnvVars(envsWithSshKey, pubkey);
			}

			submission = "unknown";
			commit_result = await safeCommitCvmProvision(client, {
				// Same-path two-phase create: prefer the one-time commit token.
				token: app.token,
				app_id: registration.appId,
				encrypted_env: encryptedEnv,
				compose_hash: app.compose_hash,
				contract_address: registration.appAuthAddress,
				deployer_address: registration.deployer,
				transaction_hash: registration.transactionHash,
				aa_op_id: aaOpId,
			});
			if (
				!commit_result.success &&
				!(commit_result.error instanceof GpuRentalPaymentRequiredError)
			) {
				if (isDefinitiveCreateRejection(commit_result.error)) {
					submission = "not_submitted";
				}
				throw commit_result.error;
			}
		} catch (error) {
			throw createRecoveryError(
				error,
				registration,
				{
					chainId: provisionKmsInfo.chain_id,
					address: provisionKmsInfo.kms_contract_address,
					finalityEtaSeconds: provisionKmsInfo.finality_eta_seconds,
					blockTag: provisionKmsInfo.block_tag,
				},
				{ flags: context.rawFlags, composeFilePath },
				submission,
			);
		}
	} else {
		// Centralized KMS or provision already has app_id
		let encrypted_env_vars: string | undefined;
		if (envsWithSshKey.length > 0) {
			if (!app.app_env_encrypt_pubkey) {
				throw new Error(
					"Provisioning did not return an environment encryption public key.",
				);
			}
			encrypted_env_vars = await encryptEnvVars(
				envsWithSshKey,
				app.app_env_encrypt_pubkey,
			);
		}

		commit_result = await safeCommitCvmProvision(client, {
			// Same-path two-phase create: prefer the one-time commit token.
			token: app.token,
			app_id: app.app_id,
			encrypted_env: encrypted_env_vars,
			compose_hash: app.compose_hash,
		});
	}

	if (!commit_result.success) {
		if (!(commit_result.error instanceof GpuRentalPaymentRequiredError)) {
			throw commit_result.error;
		}
		const { payment } = commit_result.error;
		if (validatedOptions.json !== false) {
			// A script cannot wait for a person to pay: hand over the link and stop.
			printGpuRentalPaymentRequired(
				stdout,
				client,
				validatedOptions,
				name,
				payment,
				registration,
				gpuRentalOrdersCommand(
					resolveAuthForContext(context, {
						apiToken: validatedOptions.apiToken,
					}),
					"/gpu-rental/orders",
				),
			);
			return {
				vmUuid: undefined,
				exitCode: GPU_RENTAL_PAYMENT_REQUIRED_EXIT_CODE,
			};
		}
		let order: Awaited<ReturnType<typeof waitForGpuRentalPayment>>;
		try {
			order = await waitForGpuRentalPayment(client, payment, onProgress);
		} catch (error) {
			throw registration
				? createGpuRentalPaymentRecoveryError(error, registration)
				: error;
		}
		return reportGpuRentalOrder(
			context,
			validatedOptions,
			name,
			order,
			registration,
		);
	}
	if (isCreatedGpuRentalOrder(commit_result.data)) {
		const order = commit_result.data;
		return reportGpuRentalOrder(
			context,
			validatedOptions,
			order.deployment_name,
			order,
			registration,
		);
	}
	const cvm = commit_result.data;
	const cvmId = cvm.vm_uuid ?? cvm.id;
	// Create keeps the legacy VM envelope; the waiting operation ID lives in the DTO.
	const correlationId =
		getCvmOperationId(cvm.correlation_id) ??
		getCvmOperationId(cvm.finality_wait?.correlation_id);
	const acceptance = readFinalityAcceptance(correlationId, cvm.finality_wait);
	const trackedOperation =
		acceptance ??
		(correlationId ? { correlation_id: correlationId } : undefined);
	// The SDK drops an invalid DTO but keeps the field when it was on the wire.
	const hasFinalityWait = "finality_wait" in cvm && cvm.finality_wait !== null;
	const untracked =
		!correlationId && hasFinalityWait
			? untrackedCvmOperationFields(cvmId)
			: undefined;
	const chainId = provisionKmsInfo?.chain_id ?? undefined;

	if (validatedOptions.experimentalKeyProviderType) {
		reportMrConfigV3(
			{
				app_id: cvm.app_id || app.app_id || "",
				compose_hash: app.compose_hash || "",
				key_provider: validatedOptions.experimentalKeyProviderType,
				key_provider_id: provisionKmsInfo?.k256_pubkey || "",
				instance_id: cvm.instance_id || "",
			},
			!!validatedOptions.instanceType,
		);
	}

	if (validatedOptions.wait && !untracked) {
		logger.info("Waiting for the CVM to start...");
		try {
			if (trackedOperation) {
				await waitForAcceptedCvmOperation(client, cvmId, trackedOperation, {
					chainId,
					onProgress,
				});
			} else {
				await waitForCvmCreated(client, cvmId, context, 300000);
			}
		} catch (error: unknown) {
			// Name the CVM: it exists even though the wait failed. No `cause`:
			// the error envelope unwraps a cause and would drop this message.
			const waitError = new Error(
				`The CVM ${cvmId} ${trackedOperation ? "deployment was accepted, but completion was not confirmed" : "was created but did not start"}: ${error instanceof Error ? error.message : String(error)}`,
			);
			throw waitError;
		}
	}

	// The OS image the API chose; shown because the default is not the user's
	// pick unless --image was passed.
	const os = cvm.os;
	const osImage =
		cvm.base_image ||
		(os && typeof os === "object" && "name" in os && typeof os.name === "string"
			? os.name
			: undefined);
	const pending = trackedOperation && !validatedOptions.wait;

	if (validatedOptions?.json !== false) {
		stdout.write(
			`${JSON.stringify(
				{
					success: true,
					vm_uuid: cvm.vm_uuid,
					name: cvm.name,
					app_id: cvm.app_id ?? registration?.appId,
					dashboard_url: `${CLOUD_URL}/dashboard/cvms/${cvmId}`,
					...(trackedOperation
						? {
								status: pending ? cvm.status : "completed",
								...acceptedCvmOperationFields(
									cvmId,
									pending
										? trackedOperation
										: { correlation_id: trackedOperation.correlation_id },
								),
							}
						: {}),
					...(untracked ? { status: cvm.status, ...untracked } : {}),
					...(registration
						? {
								transaction_hash: registration.transactionHash,
								app_contract_address: registration.appAuthAddress,
							}
						: {}),
					...(osImage ? { os_image: osImage } : {}),
					...(cvm.launch_token ? { launch_token: cvm.launch_token } : {}),
					...composeFileUpdatedField(validatedOptions),
				},
				null,
				2,
			)}\n`,
		);
	} else {
		const resultMessage = untracked
			? untracked.message
			: pending
				? formatAcceptedCvmOperation(cvmId, trackedOperation)
				: `CVM created successfully!\n\nCVM ID:    ${cvmId}`;
		stdout.write(
			`${resultMessage}\nName:      ${cvm.name}\nApp ID:    ${cvm.app_id ?? registration?.appId}\nDashboard URL:  ${CLOUD_URL}/dashboard/cvms/${cvmId}\n`,
		);
		if (registration) {
			stdout.write(`App contract: ${registration.appAuthAddress}\n`);
			if (!pending || !acceptance?.finality_wait.transaction) {
				stdout.write(
					`Registration transaction hash: ${registration.transactionHash}\n`,
				);
			}
		}
		if (osImage) {
			stdout.write(`OS image:  ${osImage}\n`);
		}
		if (cvm.launch_token) {
			stdout.write(
				`Launch token:   ${cvm.launch_token}\nThis is the only time the launch token is shown. Store it.\n`,
			);
		}
	}

	const appId = cvm.app_id ?? registration?.appId;
	return {
		vmUuid: typeof cvm.vm_uuid === "string" ? cvm.vm_uuid : undefined,
		appId,
	};
};

/**
 * Set the Trust Center listing once the CVM update has been accepted. The
 * listing is app-wide metadata on its own endpoint (PATCH /cvms/{id}/listed),
 * which needs an API key or session; GitHub OIDC tokens are not accepted there.
 */
async function applyListedAfterUpdate(
	client: CliApiClient,
	options: Options,
	awaitingFinality = false,
): Promise<void> {
	if (options.listed === undefined) return;
	try {
		await client.patch(`/cvms/${options.uuid}/listed`, {
			listed: options.listed,
		});
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new Error(
			`The CVM update ${awaitingFinality ? "was accepted and may still be pending" : "was already applied"}, but setting the Trust Center listing failed: ${reason}. Retry with an API key: phala api -X PATCH /cvms/${options.uuid}/listed -F listed:=${options.listed}`,
			{ cause: error },
		);
	}
	logger.info(
		`Trust Center listing ${options.listed ? "enabled" : "disabled"}.`,
	);
}

/** Why a prepared update needs no commit token, and what to do next. */
function describePreparedUpdate(prepared: {
	composeHashChanged: boolean;
	onchainKms: boolean;
}): string {
	const reason = !prepared.composeHashChanged
		? "The compose hash is unchanged."
		: prepared.onchainKms
			? "The compose hash is already allowed on-chain."
			: "This CVM does not use on-chain KMS, so no commit token is needed.";
	return `${reason} Run a normal deploy to submit the update.`;
}

/** Apply or prepare an update. Returns whether the caller can record dev OS state. */
const updateCvm = async (
	validatedOptions: Options,
	docker_compose_yml: string,
	envs: EnvVar[] | undefined,
	client: CliApiClient,
	stdout: NodeJS.WriteStream,
	context: CommandContext,
	preLaunchScriptContent: string | undefined,
	target: UpdateTarget,
	currentPolicy?: GatewayPortPolicy,
): Promise<boolean> => {
	// biome-ignore lint/suspicious/noExplicitAny: type inference issue with @phala/cloud library
	const cvm = target.cvm as any;

	// Build unified patch request
	const patchBody = buildUpdatePatchBody(
		validatedOptions,
		docker_compose_yml,
		preLaunchScriptContent,
		cvm.compose_file?.runner,
		currentPolicy,
	);
	if (envs && envs.length > 0) {
		patchBody.allowed_envs = envs.map((env) => env.key);
	}
	if (validatedOptions.prepareOnly) {
		if (validatedOptions.listed !== undefined) {
			logger.warn(
				"--listed is not applied with --prepare-only. Pass it again with --commit or a normal deploy.",
			);
		}
		// The server applies nothing for this request.
		patchBody.id = target.vmUuid;
		patchBody.prepareOnly = true;
	}

	// The backend stores the encrypted env in the patch for the two-phase update.
	if (envs && envs.length > 0) {
		const pubkey = await getEncryptPubkey(client, cvm);
		patchBody.encrypted_env = await encryptEnvVars(envs, pubkey);
	}

	logger.info(`Updating CVM ${validatedOptions.uuid}...`);
	const patchResult = await safePatchCvm(client, patchBody);
	if (!patchResult.success) {
		throw patchResult.error;
	}

	const result = patchResult.data;
	if (validatedOptions.prepareOnly && result.requiresOnChainHash === false) {
		for (const warning of unlistedPortWarnings(
			result.portPolicyUnlistedPorts,
			target.vmUuid,
		)) {
			context.stderr.write(`${warning}\n`);
		}
		if (result.status === "no_change") {
			// The API found nothing to apply: the CVM already runs this
			// configuration and no commit token exists, so this is a success.
			const message =
				"Phala Cloud reported no changes during --prepare-only. The CVM already runs this configuration.";
			if (validatedOptions.json !== false) {
				context.success({
					prepare_only: true,
					no_change: true,
					port_policy_unlisted_ports: result.portPolicyUnlistedPorts,
					message,
					...composeFileUpdatedField(validatedOptions),
				});
			} else {
				stdout.write(`${message}\n`);
			}
			return false;
		}
		if (
			result.status === "prepared" &&
			result.composeHash !== undefined &&
			result.composeHashChanged !== undefined &&
			result.onchainKms !== undefined
		) {
			const composeHash = asHex(result.composeHash);
			const message = describePreparedUpdate({
				composeHashChanged: result.composeHashChanged,
				onchainKms: result.onchainKms,
			});
			if (validatedOptions.json !== false) {
				context.success({
					prepare_only: true,
					compose_hash: composeHash,
					compose_hash_changed: result.composeHashChanged,
					onchain_kms: result.onchainKms,
					port_policy_unlisted_ports: result.portPolicyUnlistedPorts,
					message,
					...composeFileUpdatedField(validatedOptions),
				});
			} else {
				stdout.write(`Compose hash: ${composeHash}\n${message}\n`);
			}
			return false;
		}
		// An older server applies the update instead of preparing it.
		throw new Error(
			"Phala Cloud accepted the update directly during --prepare-only. It may already be applying.",
		);
	}

	const outcome = await runTwoPhaseComposeUpdate({
		phase1: async () => result,
		phase2: async (composeHash, transactionHash) => {
			const confirmResult = await safeConfirmCvmPatch(client, {
				id: validatedOptions.uuid,
				composeHash,
				transactionHash,
			});
			if (!confirmResult.success) {
				const errMsg = confirmResult.error.message;
				const status =
					"status" in confirmResult.error
						? (confirmResult.error as { status: number }).status
						: undefined;
				if (status === 466) {
					throw new Error(
						"Compose hash expired. Please retry the update from the beginning.",
					);
				}
				if (status === 467) {
					throw new Error(
						`Transaction verification failed on backend. Hash: ${transactionHash}`,
					);
				}
				if (status === 468) {
					throw new Error(
						`Compose hash not found on-chain. Contract: ${cvm.app_id}`,
					);
				}
				if (
					portPolicyErrorGuidance(confirmResult.error, validatedOptions.uuid)
				) {
					throw confirmResult.error;
				}
				throw new Error(
					`Failed to confirm CVM update after on-chain registration: ${errMsg}`,
				);
			}
			return confirmResult.data;
		},
		options: {
			prepareOnly: Boolean(validatedOptions.prepareOnly),
			privateKey: validatedOptions.privateKey,
			useCloudAa: Boolean(validatedOptions.useCloudAa),
			maxGasUsd: validatedOptions.maxGasUsd,
			client,
			stderr: context.stderr,
			rpcUrl: validatedOptions.rpcUrl,
			json: validatedOptions.json,
			debug: validatedOptions.debug,
		},
		appId: cvm.app_id,
		followUpLines: (composeHashHex, commitToken) => [
			`  phala deploy --cvm-id ${patchBody.id} \\`,
			"    --commit \\",
			`    --token ${commitToken || "<token>"} \\`,
			`    --compose-hash ${composeHashHex} \\`,
			"    --transaction-hash <tx-hash>",
		],
		stdout,
	});
	if (!("correlationId" in outcome)) {
		// --prepare-only on an on-chain CVM: registered, not applied yet.
		return false;
	}
	for (const warning of unlistedPortWarnings(
		outcome.portPolicyUnlistedPorts,
		target.vmUuid,
	)) {
		context.stderr.write(`${warning}\n`);
	}
	const correlationId = getCvmOperationId(outcome.correlationId);
	const acceptance = readFinalityAcceptance(
		correlationId,
		outcome.finalityWait,
	);
	const kmsChainId = readMapping(readMapping(target.cvm)?.kms_info)?.chain_id;
	const chainId =
		outcome.chainId ??
		(typeof kmsChainId === "number" ? kmsChainId : undefined);
	const cvmId = target.vmUuid;
	// Older responses and SDK versions may omit finality progress from a phase-two acceptance.
	const trackedOperation =
		acceptance ??
		(outcome.transactionHash && correlationId
			? { correlation_id: correlationId }
			: undefined);
	const pending = trackedOperation && !validatedOptions.wait;
	const untracked =
		!correlationId && outcome.status !== "no_change"
			? untrackedCvmOperationFields(cvmId)
			: undefined;

	await applyListedAfterUpdate(
		client,
		validatedOptions,
		Boolean(trackedOperation || untracked),
	);

	if (validatedOptions.wait && !untracked) {
		// A CVM that is not running (including a failed boot) stays stopped.
		const expectedStatus = cvm.status === "running" ? "running" : "stopped";
		const waitStartedAt = Date.now();
		if (trackedOperation) {
			await waitForAcceptedCvmOperation(client, cvmId, trackedOperation, {
				chainId,
				onProgress: deployProgress(context.stderr),
			});
			await waitForUpdatedCvmReady(
				client,
				cvmId,
				trackedOperation.correlation_id,
				context,
				expectedStatus,
				waitStartedAt,
			);
		} else {
			logger.info("Waiting for update to complete...");
			try {
				const timeoutMs = 300_000;
				// Check the operation before waiting for power state so that a
				// failed update surfaces its own error rather than just a timeout.
				if (correlationId) {
					await waitForCvmOperation(
						client,
						target.id,
						correlationId,
						timeoutMs,
					);
				}
				await waitForCvmReady(
					target.id,
					timeoutMs - (Date.now() - waitStartedAt),
					context,
					expectedStatus,
					false,
					client,
					waitStartedAt,
				);
			} catch (error: unknown) {
				const waitError = new Error(
					`Wait failed: ${error instanceof Error ? error.message : String(error)}`,
				);
				throw correlationId
					? acceptedCvmOperationWaitError(waitError, cvmId, correlationId)
					: waitError;
			}
		}
	}

	if (validatedOptions?.json !== false) {
		stdout.write(
			`${JSON.stringify(
				{
					success: true,
					vm_uuid: cvm.vm_uuid,
					name: cvm.name,
					app_id: cvm.app_id,
					dashboard_url: `${CLOUD_URL}/dashboard/cvms/${cvm.vm_uuid}`,
					port_policy_unlisted_ports: outcome.portPolicyUnlistedPorts,
					...(trackedOperation
						? {
								status: pending
									? (outcome.status ?? "in_progress")
									: "completed",
								...acceptedCvmOperationFields(
									cvmId,
									pending
										? trackedOperation
										: { correlation_id: trackedOperation.correlation_id },
								),
								transaction_hash:
									acceptance?.finality_wait?.transaction?.hash ??
									outcome.transactionHash,
								compose_hash: outcome.composeHash,
							}
						: {}),
					...(untracked
						? {
								status: outcome.status ?? "in_progress",
								...untracked,
								transaction_hash: outcome.transactionHash,
								compose_hash: outcome.composeHash,
							}
						: {}),
					...composeFileUpdatedField(validatedOptions),
				},
				null,
				2,
			)}\n`,
		);
	} else if (untracked || pending) {
		const message = untracked
			? untracked.message
			: formatAcceptedCvmOperation(cvmId, trackedOperation);
		stdout.write(`${message}\nApp ID: ${cvm.app_id}\n`);
		if (outcome.composeHash)
			stdout.write(`Compose hash: ${outcome.composeHash}\n`);
		if (outcome.transactionHash && !acceptance?.finality_wait?.transaction) {
			stdout.write(
				`Registration transaction hash: ${outcome.transactionHash}\n`,
			);
		}
	} else {
		stdout.write("CVM updated successfully!\n");
	}
	return !pending && !untracked;
};

async function waitForUpdatedCvmReady(
	client: CliApiClient,
	cvmId: string,
	correlationId: string,
	context: CommandContext,
	expectedStatus: "running" | "stopped",
	startedAt: number,
): Promise<void> {
	try {
		await waitForCvmReady(
			cvmId,
			300_000,
			context,
			expectedStatus,
			false,
			client,
			startedAt,
		);
	} catch (error) {
		throw acceptedCvmOperationWaitError(error, cvmId, correlationId);
	}
}

/**
 * Commit a previously prepared CVM update using a commit token.
 * Skips compose file reading and env processing — goes straight to the API.
 */
const commitCvmUpdate = async (
	validatedOptions: Options,
	client: CliApiClient,
	context: CommandContext,
) => {
	const { stdout, stderr } = context;
	if (!validatedOptions.token) {
		throw new Error("--token is required for --commit mode");
	}
	if (!validatedOptions.uuid) {
		throw new Error("--cvm-id is required for --commit mode");
	}
	const cvmId = validatedOptions.uuid;
	let expectedStatus: "running" | "stopped" = "running";
	if (validatedOptions.wait) {
		const auth = resolveAuthForContext(context, {
			apiToken: validatedOptions.apiToken,
		});
		if (!auth.apiKey) {
			throw new Error(
				"--commit --wait requires an API key with read access to the CVM. Run phala login, select a workspace profile, or set PHALA_CLOUD_API_KEY. The update was not submitted.",
			);
		}
		try {
			// A commit token alone can submit this update, but cannot read its result.
			await client.get(`/cvms/${encodeURIComponent(cvmId)}/operations`, {
				query: { limit: 1 },
			});
			const current = await safeGetCvmInfo(client, { id: cvmId });
			if (!current.success) throw current.error;
			expectedStatus =
				current.data.status === "running" ? "running" : "stopped";
		} catch (error) {
			throw new Error(
				`Could not verify read access to CVM ${cvmId} before committing. The update was not submitted. ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	if (!validatedOptions.transactionHash) {
		logger.info(
			"No --transaction-hash provided, using 'already-registered' (state-only check)",
		);
	}

	logger.info(`Committing CVM update for ${cvmId}...`);

	const commitResult = await safeCommitCvmUpdate(client, {
		id: validatedOptions.uuid,
		token: validatedOptions.token,
		composeHash: validatedOptions.composeHash || "",
		transactionHash: validatedOptions.transactionHash || "",
	});

	if (!commitResult.success) {
		const errMsg =
			commitResult.error instanceof Error
				? commitResult.error.message
				: String(commitResult.error);
		const isExpired = errMsg.includes("expired") || errMsg.includes("Invalid");
		const hint = isExpired
			? " Run --prepare-only again to get a new commit token."
			: "";
		throw new Error(`Failed to commit CVM update: ${errMsg}${hint}`);
	}

	const { status, finalityWait } = commitResult.data;
	const correlationId = getCvmOperationId(commitResult.data.correlationId);
	const acceptance = readFinalityAcceptance(correlationId, finalityWait);
	const pending = acceptance && !validatedOptions.wait;
	const untracked =
		!correlationId && status !== "no_change"
			? untrackedCvmOperationFields(cvmId)
			: undefined;
	await applyListedAfterUpdate(
		client,
		validatedOptions,
		Boolean(acceptance || untracked),
	);

	if (validatedOptions.wait && correlationId) {
		const waitStartedAt = Date.now();
		if (acceptance) {
			await waitForAcceptedCvmOperation(client, cvmId, acceptance, {
				onProgress: deployProgress(stderr),
			});
		} else {
			// Older API versions accept the update without a finality payload.
			await waitForAcceptedCvmOperation(
				client,
				cvmId,
				{ correlation_id: correlationId },
				{
					timeoutMs: 300_000,
					onProgress: deployProgress(stderr),
				},
			);
		}
		await waitForUpdatedCvmReady(
			client,
			cvmId,
			correlationId,
			context,
			expectedStatus,
			waitStartedAt,
		);
	}

	const transactionHash =
		acceptance?.finality_wait?.transaction?.hash ??
		(validatedOptions.transactionHash === "already-registered"
			? undefined
			: validatedOptions.transactionHash);
	if (validatedOptions.json !== false) {
		stdout.write(
			`${JSON.stringify(
				{
					success: true,
					vm_uuid: cvmId,
					correlation_id: correlationId,
					status: validatedOptions.wait && correlationId ? "completed" : status,
					...(acceptance
						? {
								...acceptedCvmOperationFields(
									cvmId,
									pending
										? acceptance
										: { correlation_id: acceptance.correlation_id },
								),
								transaction_hash: transactionHash,
								compose_hash: validatedOptions.composeHash,
							}
						: {}),
					...(untracked
						? {
								...untracked,
								transaction_hash: transactionHash,
								compose_hash: validatedOptions.composeHash,
							}
						: {}),
				},
				null,
				2,
			)}\n`,
		);
	} else if (untracked || pending) {
		const message = untracked
			? untracked.message
			: formatAcceptedCvmOperation(cvmId, acceptance);
		stdout.write(`${message}\n`);
		if (transactionHash && !acceptance?.finality_wait.transaction)
			stdout.write(`Registration transaction hash: ${transactionHash}\n`);
		if (validatedOptions.composeHash)
			stdout.write(`Compose hash: ${validatedOptions.composeHash}\n`);
	} else if (status === "no_change") {
		stdout.write("No changes to apply.\n");
	} else {
		stdout.write(
			`CVM update ${validatedOptions.wait ? "completed" : "committed"} successfully! Correlation ID: ${correlationId}\n`,
		);
	}
};

const COMPOSE_FAN_OUT_HINT =
	"Concurrent phala deploy commands for the same compose file compete for one compose commit and can invalidate each other's commit token. Deploy the app once, then add each additional CVM with `phala instances add --app-id <app-id> --node <node>`.";

function appendComposeFanOutHint(message: string): string {
	return message.includes(COMPOSE_FAN_OUT_HINT)
		? message
		: `${message}\n\n${COMPOSE_FAN_OUT_HINT}`;
}

export function addComposeFanOutHint(
	error: unknown,
	isUpdate = false,
): unknown {
	const message = error instanceof Error ? error.message : String(error);
	const normalized = message.toLowerCase();
	const isComposeConflict = normalized.includes(
		"a commit for this compose is already in progress",
	);
	const isExpiredCommitToken =
		!isUpdate &&
		(normalized.includes("invalid or expired commit token") ||
			(normalized.includes("commit token") && normalized.includes("expired")));
	if (!isComposeConflict && !isExpiredCommitToken) return error;

	const messageWithHint = appendComposeFanOutHint(message);
	if (error instanceof Error) {
		Object.defineProperty(error, "message", {
			value: messageWithHint,
			configurable: true,
			writable: true,
		});
		if ("detail" in error) {
			const detail = (error as { detail?: unknown }).detail;
			const detailWithHint =
				typeof detail === "string"
					? appendComposeFanOutHint(detail)
					: detail !== null &&
							typeof detail === "object" &&
							!Array.isArray(detail) &&
							"message" in detail &&
							typeof detail.message === "string"
						? { ...detail, message: appendComposeFanOutHint(detail.message) }
						: detail;
			Object.defineProperty(error, "detail", {
				value: detailWithHint,
				configurable: true,
				writable: true,
			});
		}
		return error;
	}
	return new Error(messageWithHint);
}

/** The JSON result field naming the compose file `--dev` edited. */
function composeFileUpdatedField(
	options: Options,
): { compose_file_updated: string } | Record<string, never> {
	return options.composeFileUpdated
		? { compose_file_updated: options.composeFileUpdated }
		: {};
}

/**
 * Save a compose the CLI added the dev box to back into the file it was read
 * from. Returns the path written, or `undefined` when there is no local file
 * to write (a pipe, or no file at all).
 *
 * `--dev` is the user's consent: no prompt, but the change is shown as a
 * diff on stderr in human mode. JSON mode stays silent and reports the path in
 * the result instead.
 */
function saveDevBoxToComposeFile({
	filePath,
	original,
	updated,
	json,
	stderr,
}: {
	filePath: string | undefined;
	original: string;
	updated: string;
	json: boolean;
	stderr: NodeJS.WriteStream;
}): string | undefined {
	const target = filePath ? resolveWritableComposeFile(filePath) : undefined;
	if (!filePath || !target) {
		logger.info(
			"The deployed compose includes a dev-box service that is not in your local compose; the source is not a regular file, so nothing was written back.",
		);
		return undefined;
	}
	try {
		writeFileAtomic(target, updated);
	} catch (error) {
		throw new Error(
			`--dev could not update ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	logger.info(
		`Saved the dev-box SSH service to ${filePath}; Phala Cloud will prepare SSH CA settings and port policy before deployment.`,
	);
	if (!json) stderr.write(unifiedDiff(filePath, original, updated));
	return filePath;
}

export async function runDeploy(
	input: DeployCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		assertNoRemovedOptions(input);
		validatePreLaunchScriptOptions(input);
		if (input.prepareOnly && (input.commit || !context.cvmId)) {
			throw new Error(
				"--prepare-only requires an existing CVM and cannot be combined with --commit.",
			);
		}
		const portPolicy = context.projectConfig.port_policy;
		if (portPolicy && input.appCompose) {
			throw new Error(
				"Do not combine [port_policy] in phala.toml with --app-compose. Choose one place to declare the policy.",
			);
		}
		// Reject create-only flags before --commit handling, file reads or any
		// prompt, so an invalid update fails first.
		if (context.cvmId) {
			assertUpdatableOptions(input);
		} else {
			assertCreateOptions(input);
		}
		// Fail on a bad preset or policy file before any file read or prompt.
		gpuPolicyFromDeployFlags(input);

		// Handle --commit mode: skip compose file reading entirely
		// commit-update endpoint is token-based (no API key required),
		// but we still need a client with the correct base URL.
		if (input.commit) {
			// Token-based commit still needs the correct base URL / API version.
			const client = await getClient(context, { apiToken: input.apiToken });

			const uuid = context.cvmId
				? CvmIdSchema.parse(context.cvmId).cvmId
				: undefined;

			await commitCvmUpdate({ ...input, uuid }, client, context);
			return 0;
		}

		// Use positional argument if provided, otherwise use the --compose option
		// Fallback to phala.toml compose_file if not specified
		const dockerComposePath =
			input.compose || context.projectConfig.compose_file;

		const client = await getApiClient({
			context,
			apiToken: input.apiToken,
			interactive: input.interactive,
		});

		if (input.upgradeDevBox && input.devOs !== true) {
			throw new Error("--upgrade-dev-box needs --dev.");
		}
		if (input.sshCa !== undefined && input.devOs === false) {
			throw new Error("--ssh-ca cannot be used with --no-dev-os.");
		}
		if (input.sshCa !== undefined && input.appCompose) {
			throw new Error(
				"--ssh-ca cannot edit an --app-compose document. Set SSH_USER_CA_KEYS on its dev-box service yourself.",
			);
		}
		const sshCaKeys =
			input.sshCa !== undefined ? readSshCaKeys(input.sshCa) : undefined;

		// `composeFilePath` is only set for a docker compose file; an
		// --app-compose document is never edited.
		const composeRead: { content: string; filePath?: string } = input.appCompose
			? { content: await readAppComposeFile(input.appCompose) }
			: await readDockerComposeFile({
					dockerComposePath: dockerComposePath,
					interactive: input.interactive,
				});
		const composeSource = composeRead.content;
		const composeFilePath = composeRead.filePath;

		// Resolve the CVM id here, once, for the dev OS record and everything
		// below. An update also needs the server's view of the CVM: the canonical
		// vm_uuid the record is keyed by, and the compose it currently runs.
		const uuid = context.cvmId
			? CvmIdSchema.parse(context.cvmId).cvmId
			: undefined;
		const updateTarget = uuid
			? await fetchUpdateTarget(client, uuid)
			: undefined;
		let currentPolicy: GatewayPortPolicy | undefined;
		if (portPolicy) {
			if (updateTarget) {
				const cvm = readMapping(updateTarget.cvm);
				if (!cvm?.vm_uuid)
					throw new Error("Phala Cloud did not return the CVM's VM UUID.");
				currentPolicy = readDeclaredPortPolicy(cvm.compose_file);
			}
			const confirmed = await confirmGatewayClosures(
				context,
				gatewayClosures(currentPolicy, portPolicy, updateTarget === undefined),
				input.confirmClose ?? [],
				canConfirmInteractively(context, input.json),
			);
			if (!confirmed) return 1;
		}

		// The dev OS mode decides the payload: below dstack 0.6 it picks the dev
		// image, on 0.6 and newer it adds the dev box service to the compose.
		// One catalog read serves the dev OS plan and the manifest_version check.
		let catalog: Promise<OsImageCatalogEntry[]> | undefined;
		const loadCatalog = () => {
			catalog ??= listOsImageCatalog(client);
			return catalog;
		};
		const devOs = await resolveDevOsTarget(loadCatalog, input, updateTarget);
		const devOsPlan = devOs.plan;
		const devOsMode = devOsPlan?.mode;
		if (sshCaKeys) {
			if (
				input.devOs !== true &&
				!composeHasCertificateDevBox(updateTarget?.compose ?? "")
			) {
				throw new Error(
					"--ssh-ca needs --dev, unless the CVM being updated already runs the certificate dev box.",
				);
			}
			if (devOsMode !== "dev-box") {
				throw new Error(
					"--ssh-ca needs the dev box of dstack 0.6 or newer; a dev OS image takes SSH keys, not a CA.",
				);
			}
		}
		// A legacy dev box the local compose leaves out stays as deployed.
		// Moving to the certificate dev box takes --upgrade-dev-box.
		const carriedDevBox =
			devOsMode === "dev-box" &&
			!input.appCompose &&
			updateTarget?.compose !== undefined &&
			!composeHasDevBoxMarkers(composeSource)
				? carryDeployedDevBox(
						composeSource,
						updateTarget.compose,
						input.upgradeDevBox,
					)
				: undefined;
		if (
			carriedDevBox === undefined &&
			!sshCaKeys &&
			devOs.origin === "carried" &&
			devOsMode === "dev-box" &&
			!composeHasDevBoxMarkers(composeSource)
		) {
			throw new Error(
				"The CVM has a dev-box service, but the compose being updated does not include it. The CLI cannot safely reconstruct its image or SSH configuration. Include the exact deployed dev-box service in your compose, pass --dev to explicitly choose the current dev configuration for this OS image, or pass --no-dev-os to remove dev-box access, then retry.",
			);
		}

		// Below dstack 0.6 the plan also picks the image: the backend ignores
		// prefer_dev when the request names one, so a production image of a
		// release that has a dev variant deploys a CVM without sshd.
		const devOsImage =
			devOsPlan?.image !== undefined && devOsPlan.image !== input.image
				? devOsPlan.image
				: undefined;
		const deployInput: Options = { ...input, portPolicy };
		if (devOsImage) deployInput.image = devOsImage;
		if (devOsPlan?.defaulted && devOsImage) {
			logger.info(
				`--dev picked ${devOsImage} (the newest dstack release with dev-box support); pass --image to choose another.`,
			);
		} else if (devOsImage) {
			logger.info(
				`--dev selected the dev OS image ${devOsImage} for this dstack release.`,
			);
		}

		// Advisory only: a catalog that cannot be read never blocks a deployment.
		const manifestWarning = await resolveManifestVersionWarning({
			image: deployInput.image,
			cvm: updateTarget?.cvm,
			loadCatalog,
		}).catch(() => undefined);
		if (manifestWarning) logger.warn(manifestWarning);

		let docker_compose_yml = composeSource;
		let devBoxAdded = false;
		// The SSH server ships as an extra service in the compose instead of a dev
		// OS image. Inject it before the payload size check so the limit covers
		// what is actually sent.
		if (carriedDevBox !== undefined) {
			docker_compose_yml = carriedDevBox;
			logger.info(
				composeHasLegacyDevBox(carriedDevBox)
					? "Kept the CVM's existing dev box service. To move to the certificate dev box, pass --dev --upgrade-dev-box; SSH login then uses certificates."
					: "Kept the CVM's existing dev box service and its CA keys.",
			);
		} else if (devOsMode === "dev-box") {
			if (input.appCompose) {
				// --app-compose is an opaque whole-document payload the API parses.
				logger.warn(
					"--dev cannot add the dev-box service to an --app-compose payload. Add it to that file's docker_compose_file yourself.",
				);
			} else {
				// A carried dev box is the user's own: keep the payload as it is when
				// it already ships one, so the update never stacks a second container
				// on port 22. An explicit flag is always authored strictly.
				const keepCarried =
					devOs.origin === "carried" && composeHasDevBoxMarkers(composeSource);
				const prepared = keepCarried
					? { compose: composeSource, added: false }
					: composeForDevOs(composeSource, devOsMode, input.upgradeDevBox);
				docker_compose_yml = prepared.compose;
				devBoxAdded = prepared.added;
				if (!prepared.added) {
					logger.info(
						"The compose already carries the dev-box SSH service; nothing to add.",
					);
				}
			}
		}

		// What goes into the user's file: the settings carried from the deployed
		// box below are only sent.
		let composeToSave: string | undefined;

		// deferred: telling the platform CA apart from a custom CA | impact: platform CA rotation needs an explicit --upgrade-dev-box per CVM | trigger: when the API exposes the platform SSH CA public keys
		if (
			!sshCaKeys &&
			!input.upgradeDevBox &&
			!input.appCompose &&
			updateTarget?.compose !== undefined
		) {
			const kept = keepDeployedDevBoxEnvironment(
				docker_compose_yml,
				updateTarget.compose,
			);
			if (kept !== docker_compose_yml) {
				composeToSave = docker_compose_yml;
				docker_compose_yml = kept;
				logger.info("Kept the CA keys of the CVM's dev box.");
			}
			if (
				composeHasSshUserCaKeys(updateTarget.compose) &&
				composeAwaitsPlatformCa(docker_compose_yml)
			) {
				throw new Error(
					"The CVM's dev box has its own SSH CA setting, which cannot be copied to your compose, and Phala Cloud would replace it with its own CA. Add SSH_USER_CA_KEYS to your dev-box service, pass --ssh-ca, or pass --dev --upgrade-dev-box to reset it.",
				);
			}
		}

		if (
			updateTarget &&
			updateTarget.compose === undefined &&
			!sshCaKeys &&
			!input.upgradeDevBox &&
			composeHasDevBoxMarkers(docker_compose_yml)
		) {
			logger.warn(
				"Phala Cloud did not return the CVM's compose, so the CA and PROXY settings of the deployed dev box could not be kept.",
			);
		}

		if (sshCaKeys) {
			docker_compose_yml = setDevBoxSshCa(
				docker_compose_yml,
				sshCaKeys,
				updateTarget?.compose,
			);
			devBoxAdded = docker_compose_yml !== composeSource;
			logger.info(
				"The dev box trusts only your SSH CA, so no SSH key on your account is needed.",
			);
		}

		// The key channel follows the final payload, not the flag. Only the full
		// canonical certificate template gets the platform key preflight; legacy
		// and custom marked dev boxes keep their existing key behavior. A box with
		// the caller's CA takes certificates too, but not the platform's.
		const sshKeyChannel = sshCaKeys
			? "certificate-dev-box"
			: resolveSshKeyChannel(devOsMode, docker_compose_yml);
		if (!sshCaKeys) {
			await requireCertificateDevBoxKey(client, sshKeyChannel, uuid);
		}

		// What a create records once the CVM exists. The dev box lives only in
		// the payload, so repeating the choice is the only way a later update
		// keeps SSH access; a payload the backend does not read as a dev box (an
		// opaque --app-compose without one) is not recorded.
		const createDevOsState: DevOsStateChange | undefined =
			devOsMode === "dev-image"
				? { kind: "remember", mode: devOsMode }
				: devOsMode === "dev-box" && composeHasDevBoxMarkers(docker_compose_yml)
					? { kind: "remember", mode: devOsMode }
					: undefined;

		// Read pre-launch script file if provided
		let preLaunchScriptContent: string | undefined;
		if (input.preLaunchScript) {
			preLaunchScriptContent = readScriptFile(
				input.preLaunchScript,
				`Pre-launch script file not found: ${input.preLaunchScript}`,
			);
		}

		// Early size check for compose payload (the SDK schema validates the
		// combined size too, but checking here gives users a faster, friendlier
		// error before any network requests)
		const composeByteLength = Buffer.byteLength(docker_compose_yml, "utf8");
		const scriptByteLength = preLaunchScriptContent
			? Buffer.byteLength(preLaunchScriptContent, "utf8")
			: 0;
		const totalPayloadBytes = composeByteLength + scriptByteLength;
		if (totalPayloadBytes > MAX_COMPOSE_PAYLOAD_BYTES) {
			const maxKB = MAX_COMPOSE_PAYLOAD_BYTES / 1024;
			const currentKB = Math.ceil(totalPayloadBytes / 1024);
			throw new Error(
				`Combined size of docker compose file and pre-launch script is too large (${currentKB}KB). Maximum allowed size is ${maxKB}KB.`,
			);
		}

		// Build options with env_file from phala.toml as fallback
		const optionsWithEnvFile: Options = {
			...deployInput,
			// If no env specified and phala.toml has env_file, use it
			env:
				deployInput.env && deployInput.env.length > 0
					? deployInput.env
					: context.projectConfig.env_file
						? [context.projectConfig.env_file]
						: undefined,
			// Fall back to ETH_RPC_URL env var (foundry/cast convention)
			rpcUrl: input.rpcUrl || process.env.ETH_RPC_URL,
		};

		const envs = await resolveEnvVars(optionsWithEnvFile);

		// Get CVM ID from context (already resolved with priority: interactive > --cvm-id > phala.toml)
		if (input.debug) {
			console.log("[DEBUG] context.cvmId:", JSON.stringify(context.cvmId));
			console.log("[DEBUG] input.cvmId:", input.cvmId);
		}

		if (input.debug) {
			console.log("[DEBUG] resolved uuid:", uuid);
			console.log("[DEBUG] isUpdate:", !!uuid);
		}

		// Save the locally authored service before deployment so the user can
		// review the compose sent for preparation. Phala Cloud may add CA settings
		// and port policy before producing the final compose hash.
		const composeFileUpdated = devBoxAdded
			? saveDevBoxToComposeFile({
					filePath: composeFilePath,
					original: composeSource,
					updated: composeToSave ?? docker_compose_yml,
					json: input.json !== false,
					stderr: context.stderr,
				})
			: undefined;
		if (composeFileUpdated) {
			deployInput.composeFileUpdated = composeFileUpdated;
		}

		if (updateTarget) {
			// Update the existing CVM
			const applied = await updateCvm(
				{
					...deployInput,
					uuid: portPolicy ? updateTarget.vmUuid : updateTarget.id,
				},
				docker_compose_yml,
				envs,
				client,
				context.stdout,
				context,
				preLaunchScriptContent,
				updateTarget,
				currentPolicy,
			);
			// Only an applied update changes what a later update should do.
			if (applied) {
				commitDevOsState(updateTarget.vmUuid, devOs.stateChange);
				if (sshCaKeys) {
					logSshCaNextSteps(readMapping(updateTarget.cvm)?.app_id);
				}
			}
		} else {
			// Deploy a new CVM
			const created: { vmUuid?: string; appId?: unknown; exitCode?: number } =
				await deployNewCvm(
					deployInput,
					docker_compose_yml,
					envs ?? [],
					client,
					composeFilePath,
					context.projectConfig,
					preLaunchScriptContent,
					devOsMode,
					sshKeyChannel,
					context,
				);
			if ("exitCode" in created) return created.exitCode;
			commitDevOsState(created.vmUuid, createDevOsState);
			if (sshCaKeys) logSshCaNextSteps(created.appId);
		}
		return 0;
	} catch (error) {
		const isUpdate = Boolean(context.cvmId);
		context.failWithError(addComposeFanOutHint(error, isUpdate), {
			operation: isUpdate ? "CVM update" : "CVM deployment",
			debug: input.debug,
			guidance:
				portPolicyErrorGuidance(
					error,
					input.cvmId ?? context.projectConfig.cvm_id,
				) ??
				(isUpdate
					? isDataWipeConfirmError(error)
						? DATA_WIPE_CONFIRM_GUIDANCE
						: "Check the CVM status before retrying. Include the Request ID when contacting support."
					: "Include the Request ID when contacting support."),
		});
		return 1;
	}
}
