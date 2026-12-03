import { z } from "zod";

/**
 * Attestation platforms `requirements.platforms` may name. dstack refuses to
 * boot a compose that names any other value, so the CLI rejects it up front.
 * Source of truth: the TeeVariant enum in the dstack repo
 * (dstack-types/src/lib.rs) — mirror any new dstack platform here.
 */
export const ATTESTATION_PLATFORMS = [
	"dstack-tdx",
	"dstack-gcp-tdx",
	"dstack-amd-sev-snp",
	"dstack-nitro-enclave",
	"dstack-aws-nitro-tpm",
] as const;

/**
 * Short aliases `--platform` and phala.toml `platforms` accept next to the
 * full names. Unknown values still fail validation.
 */
export const PLATFORM_ALIASES: Readonly<
	Record<string, (typeof ATTESTATION_PLATFORMS)[number]>
> = {
	tdx: "dstack-tdx",
	gcp: "dstack-gcp-tdx",
	sev: "dstack-amd-sev-snp",
	snp: "dstack-amd-sev-snp",
	tpm: "dstack-aws-nitro-tpm",
	nitro: "dstack-nitro-enclave",
};

/** Expands a platform value: aliases resolve, full names pass through. */
export function expandPlatformAlias(
	value: string,
): (typeof ATTESTATION_PLATFORMS)[number] {
	return (
		PLATFORM_ALIASES[value] ?? (value as (typeof ATTESTATION_PLATFORMS)[number])
	);
}

/**
 * Expands one platform input into full platform names. Accepts a single name
 * or alias, or several comma-separated (`"tdx,snp"`): platform names never
 * contain commas, so splitting is unambiguous here — unlike `--env`, whose
 * values may legitimately carry commas and which must never be split.
 */
export function splitPlatformFlag(
	value: string,
): Array<(typeof ATTESTATION_PLATFORMS)[number]> {
	return value
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part !== "")
		.map(expandPlatformAlias);
}

/**
 * Platform list input (CLI flag or phala.toml `platforms`): comma-separated
 * entries and aliases expand, then every value must be a platform dstack
 * knows, or validation fails before any request is sent.
 */
export const platformListSchema = z
	.array(z.string())
	.min(1)
	.transform((values) => values.flatMap(splitPlatformFlag))
	.pipe(z.array(z.enum(ATTESTATION_PLATFORMS)).min(1));
