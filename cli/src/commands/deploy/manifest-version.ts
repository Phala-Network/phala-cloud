/**
 * Warn when a deployment runs an app compose with an integer
 * `manifest_version`.
 *
 * The CLI never writes `manifest_version`: Phala Cloud sets it from the OS
 * image, as the integer `2` below dstack 0.6.0 and as the string `"3"` from
 * 0.6.0 on, whatever the request (or an `--app-compose` file) carries. dstack
 * 0.5.x guests parse integer manifest versions and refuse the string form, so
 * a compose with an integer `manifest_version` also boots on every 0.5.x OS
 * image the KMS admits, development images with sshd included, while a compose
 * with `"3"` fails closed there. The OS image release is therefore what decides
 * whether the warning applies.
 */

import {
	type OsImageCatalogEntry,
	findOsImage,
	parseImageVersion,
} from "./dev-box";

/** The first dstack release whose app compose carries `manifest_version` "3". */
const STRING_MANIFEST_MIN_VERSION: readonly number[] = [0, 6, 0];

function isBelowStringManifest(version: readonly number[]): boolean {
	for (let i = 0; i < STRING_MANIFEST_MIN_VERSION.length; i += 1) {
		const difference =
			(version[i] ?? 0) - (STRING_MANIFEST_MIN_VERSION[i] ?? 0);
		if (difference !== 0) return difference < 0;
	}
	return false;
}

export function integerManifestVersionWarning(release: string): string {
	return `dstack OS ${release} runs this CVM's app compose with the integer manifest_version 2. dstack 0.5.x guests accept integer manifest versions, so this compose also boots on every 0.5.x OS image the KMS admits, including development images with sshd. Deploy a dstack 0.6.0+ OS image (--image), where the app compose carries the string manifest_version "3" that 0.5.x guests refuse to boot.`;
}

/**
 * The fallback when the CVM's OS release is unknown: only the deployed
 * compose's integer `manifest_version` is a fact, so the message states it
 * instead of inferring a release below 0.6.0 (early 0.6 revisions also
 * stored the integer form).
 */
function deployedIntegerManifestVersionWarning(): string {
	return `This CVM's deployed app compose carries the integer manifest_version 2. dstack 0.5.x guests accept integer manifest versions, so if this CVM runs one, the compose also boots on every 0.5.x OS image the KMS admits, including development images with sshd. Deploy a dstack 0.6.0+ OS image (--image), where the app compose carries the string manifest_version "3" that 0.5.x guests refuse to boot.`;
}

function readMapping(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

/** What decides the OS release a deployment lands on, as far as the CLI knows. */
export interface ManifestVersionTarget {
	/** The `--image` the request sends, if any. */
	readonly image?: string;
	/** The CVM detail of an update target; undefined for a create. */
	readonly cvm?: unknown;
	/** Loads the OS image catalog; only called when `image` is set. */
	readonly loadCatalog: () => Promise<readonly OsImageCatalogEntry[]>;
}

/**
 * The warning for a deployment whose app compose will carry an integer
 * `manifest_version`, or undefined when it will not or the CLI cannot tell.
 *
 * A pinned image decides through the OS image catalog. Without one, a create
 * gets the backend's default image, and an update keeps the CVM's image: its
 * reported OS release decides, or failing that the type of the deployed
 * compose's `manifest_version`.
 */
export async function resolveManifestVersionWarning(
	target: ManifestVersionTarget,
): Promise<string | undefined> {
	if (target.image !== undefined) {
		const entry = findOsImage(await target.loadCatalog(), target.image);
		const version = parseImageVersion(entry?.version);
		if (!entry || !version) return undefined;
		return isBelowStringManifest(version)
			? integerManifestVersionWarning(entry.version)
			: undefined;
	}
	const cvm = readMapping(target.cvm);
	if (!cvm) return undefined;
	const release = readMapping(cvm.os)?.version;
	if (typeof release === "string") {
		const version = parseImageVersion(release);
		if (version) {
			return isBelowStringManifest(version)
				? integerManifestVersionWarning(release)
				: undefined;
		}
	}
	const manifestVersion = readMapping(cvm.compose_file)?.manifest_version;
	return typeof manifestVersion === "number"
		? deployedIntegerManifestVersionWarning()
		: undefined;
}
