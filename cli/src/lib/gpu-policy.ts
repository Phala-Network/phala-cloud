import { readFileSync } from "node:fs";
import { z } from "zod";

/**
 * Guest-enforced GPU policy (`requirements.gpu_policy`). The guest measures the
 * object exactly as sent, so every helper here keeps the caller's object
 * untouched: no defaults are added and no keys are reordered.
 */
const gpuPolicySchema = z.strictObject({
	allow_debug: z.boolean().optional(),
	allow_devtools: z.boolean().optional(),
	allow_insecure_boot: z.boolean().optional(),
	attest_gpu: z.boolean().optional(),
	rego: z
		.string()
		.refine(
			(value) => value.trim() !== "",
			"rego must not be empty; omit the key to use the default policy",
		)
		.optional(),
});

export type GpuPolicy = z.infer<typeof gpuPolicySchema>;

export const GPU_POLICY_PRESETS = {
	"attestation-off": { attest_gpu: false },
	devtools: { allow_devtools: true, attest_gpu: false },
} as const satisfies Record<string, GpuPolicy>;

export type GpuPolicyPreset = keyof typeof GPU_POLICY_PRESETS;

export const GPU_POLICY_PRESET_NAMES = Object.keys(
	GPU_POLICY_PRESETS,
) as GpuPolicyPreset[];

const RESET_HINT =
	'Use "phala gpu-policy reset" to return to the default policy.';

export function isGpuPolicyPreset(value: string): value is GpuPolicyPreset {
	return Object.hasOwn(GPU_POLICY_PRESETS, value);
}

export function gpuPolicyPreset(name: string, fileFlag = "--file"): GpuPolicy {
	if (!isGpuPolicyPreset(name)) {
		throw new Error(
			`Unknown GPU policy preset "${name}". Use ${GPU_POLICY_PRESET_NAMES.join(" or ")}, or pass ${fileFlag}.`,
		);
	}
	return { ...GPU_POLICY_PRESETS[name] };
}

/**
 * Validate a user-supplied policy with the rules the API applies to a PATCH:
 * a non-empty JSON object with the five dstack keys, strict types, no null
 * values and a non-empty `rego`. Returns the parsed object as written.
 */
export function parseGpuPolicyJson(text: string, source: string): GpuPolicy {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		throw new Error(
			`${source} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (value === null) {
		throw new Error(`${source} is null. ${RESET_HINT}`);
	}
	if (typeof value !== "object" || Array.isArray(value)) {
		throw new Error(`${source} must be a JSON object.`);
	}
	if (Object.keys(value).length === 0) {
		throw new Error(`${source} is an empty object. ${RESET_HINT}`);
	}
	const result = gpuPolicySchema.safeParse(value);
	if (!result.success) {
		const issues = result.error.issues
			.map((issue) =>
				issue.path.length > 0
					? `${issue.path.join(".")}: ${issue.message}`
					: issue.message,
			)
			.join("\n");
		throw new Error(`Invalid GPU policy in ${source}:\n${issues}`);
	}
	return value as GpuPolicy;
}

export function readGpuPolicyFile(path: string): GpuPolicy {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		throw new Error(
			`Cannot read GPU policy file ${path}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	return parseGpuPolicyJson(text, path);
}

/**
 * The policy a deploy sets through `--gpu-policy` or `--gpu-policy-file`, or
 * undefined when neither flag is given.
 */
export function gpuPolicyFromDeployFlags(flags: {
	gpuPolicy?: string;
	gpuPolicyFile?: string;
}): GpuPolicy | undefined {
	if (flags.gpuPolicy !== undefined && flags.gpuPolicyFile !== undefined)
		throw new Error("--gpu-policy cannot be used with --gpu-policy-file.");
	if (flags.gpuPolicy !== undefined)
		return gpuPolicyPreset(flags.gpuPolicy, "--gpu-policy-file");
	if (flags.gpuPolicyFile !== undefined)
		return readGpuPolicyFile(flags.gpuPolicyFile);
	return undefined;
}

function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value !== null && typeof value === "object") {
		return `{${Object.entries(value)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

/**
 * Compare two policies the way the guest measures them: by key set and values,
 * not key order. An absent policy only equals an absent policy, because `{}`
 * and an absent key hash differently.
 */
export function gpuPolicyEquals(
	a: GpuPolicy | undefined,
	b: GpuPolicy | undefined,
): boolean {
	if (a === undefined || b === undefined) return a === b;
	return canonicalJson(a) === canonicalJson(b);
}

export type GpuPolicyConfiguration =
	| "default"
	| "attestation-off"
	| "devtools"
	| "custom";

export function gpuPolicyConfiguration(
	policy: GpuPolicy | undefined,
): GpuPolicyConfiguration {
	// `{}` hashes differently from an absent policy but the guest applies the same defaults.
	if (policy === undefined || Object.keys(policy).length === 0)
		return "default";
	for (const name of GPU_POLICY_PRESET_NAMES) {
		if (gpuPolicyEquals(policy, GPU_POLICY_PRESETS[name])) return name;
	}
	return "custom";
}

const CONFIGURATION_LABELS: Record<GpuPolicyConfiguration, string> = {
	default: "Default (GPU attestation on)",
	"attestation-off":
		"Attestation off (GPU attestation skipped, no GPU evidence)",
	devtools:
		"DevTools (profiling and debug tools, GPU memory not confidential, no GPU evidence)",
	custom: "Custom policy",
};

export function describeGpuPolicy(policy: GpuPolicy | undefined): string {
	const configuration = gpuPolicyConfiguration(policy);
	const label = CONFIGURATION_LABELS[configuration];
	if (policy !== undefined && Object.keys(policy).length === 0)
		return `${label}, stored as {}`;
	return policy === undefined || configuration !== "custom"
		? label
		: `${label}: ${JSON.stringify(policy)}`;
}

/** What the user gives up with this policy; empty for the default policy. */
export function gpuPolicyTradeOffs(policy: GpuPolicy | undefined): string[] {
	const lines: string[] = [];
	if (policy?.allow_devtools === true && policy.attest_gpu === false) {
		lines.push(
			"DevTools: GPU memory is not confidential and GPU attestation is skipped.",
		);
	} else if (policy?.attest_gpu === false) {
		lines.push("GPU attestation is skipped.");
	}
	return lines;
}

/** `requirements.gpu_policy` declared in a CVM's compose file, if any. */
export function readDeclaredGpuPolicy(
	composeFile: unknown,
): GpuPolicy | undefined {
	let compose = composeFile;
	if (typeof compose === "string") {
		try {
			compose = JSON.parse(compose);
		} catch {
			return undefined;
		}
	}
	if (compose === null || typeof compose !== "object") return undefined;
	const requirements = (compose as { requirements?: unknown }).requirements;
	if (requirements === null || typeof requirements !== "object")
		return undefined;
	const policy = (requirements as { gpu_policy?: unknown }).gpu_policy;
	if (policy === null || typeof policy !== "object" || Array.isArray(policy))
		return undefined;
	return policy as GpuPolicy;
}

/** dstack OS 0.6.0 or later accepts `requirements`; undefined when unknown. */
export function osSupportsRequirements(
	osName: string | null | undefined,
): boolean | undefined {
	const match = osName?.match(/(\d+)\.(\d+)\.(\d+)/);
	if (!match) return undefined;
	const [, major, minor] = match.map(Number);
	return major > 0 || minor >= 6;
}
