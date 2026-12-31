/**
 * `phala deploy --dev-os` compose rewriting for dstack 0.6 and newer.
 *
 * Older dstack releases ship a dev OS image with sshd built in, so `--dev-os`
 * only had to ask the backend to pick that image (`prefer_dev`). dstack 0.6
 * dropped the dev image: SSH access comes from a certificate-only `dev-box`
 * container that joins the app compose and runs go-mmproxy in the host PID,
 * network and UTS namespaces. Legacy dev images and previously deployed
 * dev-box services keep their existing key and connection behavior.
 *
 * Everything here is pure: the OS image catalog is fetched by the caller and
 * passed in.
 *
 * Reading and writing are deliberately separate. Deciding whether a compose
 * already carries a dev box works on the *parsed* YAML, so anchors, merge keys,
 * flow mappings, inline comments and the `True`/`yes` boolean spellings the
 * backend's PyYAML accepts are all understood the same way the backend
 * understands them. Writing (adding the service) still edits the text at the
 * two places it changes — the end of the top-level `services` mapping and the
 * top-level `volumes` mapping — so the user's comments, anchors and formatting
 * survive deployment.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sshKeyFingerprint } from "@/src/utils/ssh-utils";
import { isDeepStrictEqual } from "node:util";
import {
	asMapping,
	declaredVolumeNames,
	insertComposeService,
	replaceComposeService,
	parseCompose,
	type YamlMapping,
} from "@/src/lib/compose-text";

/**
 * Marks a service as the dev box. The backend detects the dev box from these
 * four keys alone, so the CLI refuses to author anything it would read
 * differently.
 *
 * `privileged` is the one YAML boolean among them: only a boolean `true`
 * counts, never the quoted string `"true"`. The other three are the string
 * `host`.
 */
const DEV_BOX_MARKERS: ReadonlyArray<readonly [string, boolean | string]> = [
	["privileged", true],
	["pid", "host"],
	["network_mode", "host"],
	["uts", "host"],
];

export const DEV_BOX_SERVICE_NAME = "dev-box";
const DEV_BOX_IMAGE_REPOSITORY = "ghcr.io/dstack-tee/dstack-dev-box";
export const DEV_BOX_IMAGE = `${DEV_BOX_IMAGE_REPOSITORY}:sha-a376de0@sha256:e72009ef18668fdb9ed02f10faffb528592e0274923a1a04f5aa733232b59e53`;
const LEGACY_DEV_BOX_IMAGE = `${DEV_BOX_IMAGE_REPOSITORY}:sha-7725235@sha256:0dc661ea51fcbd70007d117b9e60883d9a96bac510a80683f5bdd6b7947b0291`;

/**
 * The image references a compose must use to count as the CLI's dev box.
 *
 * Exact match on purpose: a tag or digest of the same repository points at a
 * build this CLI has not chosen, and the dev box is the container that grants
 * SSH access to the whole host. When the injection pin above moves, update this
 * list in the same commit.
 */
const DEV_BOX_IMAGE_PINS: readonly string[] = [
	DEV_BOX_IMAGE,
	LEGACY_DEV_BOX_IMAGE,
];

/** The env var the dev box's entrypoint merges the user_config keys with. */
const LEGACY_DEV_BOX_ENV_KEY = "SSH_AUTHORIZED_KEYS";

/**
 * Named volumes the dev box owns, as `[name, mount path]`. They keep host keys
 * and `/root` across redeploys, so a compose that already uses either name for
 * something else cannot host a dev box.
 */
const DEV_BOX_NAMED_VOLUMES: ReadonlyArray<readonly [string, string]> = [
	["ssh-host-keys", "/etc/ssh/host-keys"],
	["home", "/root"],
];

const DEV_BOX_VOLUME_NAMES = DEV_BOX_NAMED_VOLUMES.map(([name]) => name);

/**
 * Required mounts, as `[source, target]`. The dev box reads the host's
 * filesystem and keeps its host keys and `/root` on named volumes, so a
 * service without them cannot be the SSH server the platform relies on.
 */
const LEGACY_DEV_BOX_REQUIRED_MOUNTS: ReadonlyArray<readonly [string, string]> =
	[
		["/", "/host"],
		["ssh-host-keys", "/etc/ssh/host-keys"],
		["home", "/root"],
	];

const CERTIFICATE_DEV_BOX_VOLUMES = [
	"/:/host:rslave",
	"/var/run/docker.sock:/var/run/docker.sock",
	"/var/run/dstack.sock:/var/run/dstack.sock",
	"/dev/pts:/dev/pts",
	"ssh-host-keys:/etc/ssh/host-keys",
	"home:/root",
] as const;

const CERTIFICATE_DEV_BOX_SERVICE: Readonly<Record<string, unknown>> =
	Object.freeze({
		image: DEV_BOX_IMAGE,
		restart: "unless-stopped",
		...Object.fromEntries(DEV_BOX_MARKERS),
		volumes: CERTIFICATE_DEV_BOX_VOLUMES,
	});

/**
 * Fields that replace or delay the entrypoint, or park the service behind a
 * profile. `entrypoint` is stricter than the other two: in compose an empty
 * entrypoint replaces the image's and runs nothing, so only "absent" counts as
 * unset there.
 */
const DEV_BOX_DISQUALIFYING_FIELDS = ["command", "profiles"] as const;

/** dstack release that replaced the dev OS image with the dev-box container. */
const DEV_BOX_MIN_VERSION: readonly number[] = [0, 6, 0];

export const OS_IMAGES_HINT =
	"Run `phala os-images` to list the available images and pass one with --image <slug>.";

export type DevOsMode = "dev-box" | "dev-image";

/** The fields of `GET /os-images` that decide how `--dev-os` is satisfied. */
export interface OsImageCatalogEntry {
	readonly name: string;
	readonly slug: string;
	readonly version: string;
	readonly is_dev: boolean;
	readonly requires_gpu: boolean;
	readonly os_image_hash: string | null;
}

/** How a deployment satisfies `--dev-os`, and with which image. */
export interface DevOsPlan {
	readonly mode: DevOsMode;
	/**
	 * The OS image to send. Below dstack 0.6 this is the dev variant of the
	 * requested release, because sshd comes from the image itself; otherwise the
	 * image the caller asked for. Undefined when the plan only repeats a recorded
	 * choice and the caller's own image stands.
	 */
	readonly image?: string;
	/** True when no image was pinned and the plan chose the newest suitable one. */
	readonly defaulted?: boolean;
}

/**
 * Parse an OS image release such as `0.5.7`, `0.5.4.1` or `0.6.0-rc1` into
 * comparable parts. Returns undefined when the value carries no release, which
 * is a catalog problem rather than a user choice.
 */
export function parseImageVersion(
	release: string | undefined,
): number[] | undefined {
	if (!release) return undefined;
	const match =
		/(\d+)\.(\d+)\.(\d+)/.exec(release) ?? /(\d+)\.(\d+)/.exec(release);
	if (!match) return undefined;
	return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

function compareVersions(left: number[], right: readonly number[]): number {
	const length = Math.max(left.length, right.length);
	for (let i = 0; i < length; i += 1) {
		const difference = (left[i] ?? 0) - (right[i] ?? 0);
		if (difference !== 0) return difference;
	}
	return 0;
}

/** Whether an image reference names the dev-box repository, on any tag. */
function usesDevBoxRepository(image: unknown): boolean {
	if (typeof image !== "string") return false;
	const value = image.trim();
	return (
		value === DEV_BOX_IMAGE_REPOSITORY ||
		value.startsWith(`${DEV_BOX_IMAGE_REPOSITORY}:`) ||
		value.startsWith(`${DEV_BOX_IMAGE_REPOSITORY}@`)
	);
}

/** Whether an image reference is exactly one of the pins the CLI injects. */
function isPinnedDevBoxImage(image: unknown): boolean {
	return typeof image === "string" && DEV_BOX_IMAGE_PINS.includes(image.trim());
}

/** Catalog naming for a dev OS image: `dev-0.5.7`, `dstack-dev-0.5.7`. */
const DEV_IMAGE_NAME = /(^|[-_.])dev([-_.]|$)/i;

/** Whether a catalog entry ships a dev OS image (sshd built in). */
function isDevImage(entry: OsImageCatalogEntry): boolean {
	return (
		entry.is_dev ||
		DEV_IMAGE_NAME.test(entry.name) ||
		DEV_IMAGE_NAME.test(entry.slug)
	);
}

/**
 * Whether an `--image` value names a dev OS image (dstack 0.5 and older, sshd
 * built in). Such a deployment is a dev OS deployment whether or not `--dev`
 * was passed. An image the catalog does not know is not one.
 */
export function namesDevOsImage(
	catalog: readonly OsImageCatalogEntry[],
	identifier: string,
): boolean {
	const image = findOsImage(catalog, identifier);
	return image !== undefined && isDevImage(image);
}

/**
 * Find the catalog entry an `--image` value names. The backend identifies an
 * image by slug, and accepts a name or an image hash when resolving an
 * existing CVM, so all three forms are tried here.
 */
export function findOsImage(
	catalog: readonly OsImageCatalogEntry[],
	identifier: string,
): OsImageCatalogEntry | undefined {
	const matches = (predicate: (entry: OsImageCatalogEntry) => boolean) => {
		const found = catalog.filter(predicate);
		return found.length === 1 ? found[0] : undefined;
	};
	return (
		matches((entry) => entry.slug === identifier) ??
		matches((entry) => entry.name === identifier) ??
		matches((entry) => entry.os_image_hash === identifier)
	);
}

/**
 * The image `--dev` uses when none is pinned: the newest dstack release that
 * has dev-box support, never a dev OS image.
 *
 * Among images sharing the newest release, one without a GPU requirement wins:
 * the CLI cannot tell from the flags whether the deployment targets a GPU, so
 * the plain image is the safe default.
 */
function pickDefaultDevBoxImage(
	catalog: readonly OsImageCatalogEntry[],
): OsImageCatalogEntry {
	const candidates = catalog.flatMap((entry) => {
		const version = parseImageVersion(entry.version);
		return version &&
			!isDevImage(entry) &&
			compareVersions(version, DEV_BOX_MIN_VERSION) >= 0
			? [{ entry, version }]
			: [];
	});
	const best = candidates.reduce<(typeof candidates)[number] | undefined>(
		(current, candidate) => {
			if (!current) return candidate;
			const byVersion = compareVersions(candidate.version, current.version);
			if (byVersion !== 0) return byVersion > 0 ? candidate : current;
			return current.entry.requires_gpu && !candidate.entry.requires_gpu
				? candidate
				: current;
		},
		undefined,
	);
	if (!best) {
		throw new Error(
			`--dev found no dstack release with dev-box support (0.6 or newer) in the OS image catalog. ${OS_IMAGES_HINT}`,
		);
	}
	return best.entry;
}

/**
 * The dev OS images of the same dstack release.
 *
 * Below dstack 0.6 sshd lives in the image, so `--dev` cannot be satisfied
 * by a production image of that release. The catalog marks the dev variants
 * with `is_dev`; older rows only carry it in the name.
 */
function findDevImageVariants(
	catalog: readonly OsImageCatalogEntry[],
	image: OsImageCatalogEntry,
): OsImageCatalogEntry[] {
	const version = parseImageVersion(image.version);
	if (!version) return [];
	return catalog.filter(
		(entry) =>
			entry.slug !== image.slug &&
			isDevImage(entry) &&
			compareVersions(parseImageVersion(entry.version) ?? [], version) === 0,
	);
}

/**
 * Decide how `--dev` is satisfied for the OS image the user pinned, or, when
 * none is pinned, pick the newest release with dev-box support.
 *
 * The release decides it, never a guess: an image that is not in the catalog
 * would leave the CLI unable to tell whether to prefer a dev image or to inject
 * the dev box, and guessing 0.6 silently produces a CVM with the wrong SSH
 * setup.
 *
 * Below 0.6 the plan also resolves the *image*. The backend ignores
 * `prefer_dev` when the request names an image, so passing a production image
 * of a release that has a dev variant would deploy a CVM with no sshd at all.
 */
export function resolveDevOsPlan(
	identifier: string | undefined,
	catalog: readonly OsImageCatalogEntry[],
): DevOsPlan {
	if (identifier === undefined) {
		return {
			mode: "dev-box",
			image: pickDefaultDevBoxImage(catalog).slug,
			defaulted: true,
		};
	}
	const requested = identifier;
	const image = findOsImage(catalog, requested);
	if (!image) {
		throw new Error(
			`--dev-os cannot tell which dstack release the OS image "${requested}" is: it is not in the OS image catalog. ${OS_IMAGES_HINT}`,
		);
	}

	const version = parseImageVersion(image.version);
	if (!version) {
		throw new Error(
			`OS image "${requested}" has no recognizable dstack release (version "${image.version}").`,
		);
	}

	if (compareVersions(version, DEV_BOX_MIN_VERSION) >= 0) {
		return { mode: "dev-box", image: requested };
	}

	if (isDevImage(image)) {
		return { mode: "dev-image", image: requested };
	}

	const variants = findDevImageVariants(catalog, image);
	if (variants.length === 1) {
		return {
			mode: "dev-image",
			image: (variants[0] as OsImageCatalogEntry).slug,
		};
	}
	if (variants.length > 1) {
		throw new Error(
			`--dev-os cannot pick the dev OS image for "${requested}": the catalog holds ${variants.length} dev variants of dstack ${image.version} (${variants.map((entry) => entry.slug).join(", ")}). ${OS_IMAGES_HINT}`,
		);
	}
	throw new Error(
		`--dev-os cannot use the OS image "${requested}": dstack releases below 0.6 take SSH from a dev OS image, and the catalog has no dev variant of "${image.version}". ${OS_IMAGES_HINT}`,
	);
}

/** The services of a compose, or undefined when the section is not a mapping. */
function composeServices(composeYaml: string): YamlMapping | undefined {
	const root = asMapping(parseCompose(composeYaml));
	return root ? asMapping(root.services) : undefined;
}

/** Text of a scalar, trimmed; empty for anything else. */
function textValue(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

/** Whether a service field says nothing: absent, null, blank or empty collection. */
function isBlank(value: unknown): boolean {
	if (value == null) return true;
	if (typeof value === "string") return value.trim() === "";
	if (Array.isArray(value)) return value.length === 0;
	const mapping = asMapping(value);
	return mapping !== undefined && Object.keys(mapping).length === 0;
}

/**
 * Whether an `entrypoint` is unset.
 *
 * Only absent or null. `entrypoint: []` and `entrypoint: ""` replace the
 * image's entrypoint with nothing, which leaves no sshd running, so they are
 * not the dev box however many markers the service carries.
 */
function isEntrypointUnset(value: unknown): boolean {
	return value == null;
}

/** Whether a service carries every dev-box marker. */
function hasDevBoxMarkers(service: YamlMapping): boolean {
	return DEV_BOX_MARKERS.every(([key, expected]) =>
		typeof expected === "boolean"
			? service[key] === true
			: service[key] === expected,
	);
}

/**
 * The whole `SSH_AUTHORIZED_KEYS` value, when it passes the platform keys
 * through: `$DSTACK_AUTHORIZED_KEYS`, `${DSTACK_AUTHORIZED_KEYS}`, or either
 * default form (`${DSTACK_AUTHORIZED_KEYS:-...}` / `${DSTACK_AUTHORIZED_KEYS-...}`).
 *
 * Anchored on purpose, and deliberately narrow — it mirrors the launch form's
 * `bindsAuthorizedKeys`:
 * - `:+` / `+` substitute an *alternate* value when the variable is set, so
 *   `${DSTACK_AUTHORIZED_KEYS:+x}` hands sshd `x` instead of the keys;
 * - `:?` / `?` make the expansion *fail* when the variable is unset, and a
 *   deployment whose keys come from `user_config` only leaves it unset, so the
 *   container would not start at all — it never falls back to those keys;
 * - `$${...}` is compose's escape for a literal `$`, so nothing is expanded;
 * - any prefix or suffix (`prefix${...}`, `${...}suffix`) makes the variable
 *   part of a larger string, which is not a key list any more;
 * - the default itself may not contain braces: nested expressions are not
 *   resolved here, and a default that may contain `}` can smuggle a suffix past
 *   the closing brace (`${DSTACK_AUTHORIZED_KEYS:-}suffix}`).
 */
const AUTHORIZED_KEYS_REFERENCE =
	/^\$(?:DSTACK_AUTHORIZED_KEYS|\{DSTACK_AUTHORIZED_KEYS(?::?-[^{}]*)?\})$/;

/**
 * A service's `environment`, in list or mapping form, as name/value pairs.
 *
 * The value is null when the entry only names a variable (`KEY:` in a mapping,
 * a bare `KEY` in a list), which compose fills from the host environment — no
 * binding of its own.
 */
function serviceEnvironment(
	service: YamlMapping,
): Array<{ name: string; value: string | null }> {
	const environment = service.environment;
	const mapping = asMapping(environment);
	if (mapping) {
		return Object.entries(mapping).map(([name, value]) => ({
			name: name.trim(),
			value: typeof value === "string" ? value.trim() : null,
		}));
	}
	if (!Array.isArray(environment)) return [];
	return environment.map((entry) => {
		const text = typeof entry === "string" ? entry : "";
		const separator = text.indexOf("=");
		if (separator < 0) return { name: text.trim(), value: null };
		return {
			name: text.slice(0, separator).trim(),
			value: text.slice(separator + 1).trim(),
		};
	});
}

/**
 * Whether the dev box's env actually delivers the platform's key variable.
 *
 * The name alone is not a binding: `SSH_AUTHORIZED_KEYS=` and
 * `SSH_AUTHORIZED_KEYS=${SOME_OTHER_VAR}` both declare it and hand sshd
 * nothing, so a service carrying either is not the box this platform relies on
 * — it is refused, never skipped as if it were canonical. The whole value has
 * to be the variable; see `AUTHORIZED_KEYS_REFERENCE`.
 */
function bindsAuthorizedKeys(service: YamlMapping): boolean {
	return serviceEnvironment(service).some(
		(entry) =>
			entry.name === LEGACY_DEV_BOX_ENV_KEY &&
			entry.value !== null &&
			AUTHORIZED_KEYS_REFERENCE.test(entry.value),
	);
}

/** The complete canonical certificate service, optionally with injected SSH settings. */
function isCanonicalCertificateDevBoxService(service: YamlMapping): boolean {
	const hasEnvironment = Object.hasOwn(service, "environment");
	const expectedKeys = new Set(Object.keys(CERTIFICATE_DEV_BOX_SERVICE));
	if (hasEnvironment) expectedKeys.add("environment");
	const actualKeys = Object.keys(service);
	if (
		actualKeys.length !== expectedKeys.size ||
		actualKeys.some((key) => !expectedKeys.has(key))
	) {
		return false;
	}
	if (
		service.image !== CERTIFICATE_DEV_BOX_SERVICE.image ||
		service.restart !== CERTIFICATE_DEV_BOX_SERVICE.restart ||
		!hasDevBoxMarkers(service)
	) {
		return false;
	}

	const volumes = service.volumes;
	const expectedVolumes = new Set<string>(CERTIFICATE_DEV_BOX_VOLUMES);
	if (
		!Array.isArray(volumes) ||
		volumes.length !== expectedVolumes.size ||
		volumes.some(
			(volume) => typeof volume !== "string" || !expectedVolumes.has(volume),
		) ||
		new Set(volumes).size !== expectedVolumes.size
	) {
		return false;
	}

	if (!hasEnvironment) return true;
	const environment = asMapping(service.environment);
	if (!environment) return false;
	const {
		SSH_USER_CA_KEYS: caKeys,
		SSH_PROXY_PROTOCOL: proxyProtocol,
		...unknown
	} = environment;
	if (Object.keys(unknown).length > 0) return false;
	if (
		Object.hasOwn(environment, "SSH_PROXY_PROTOCOL") &&
		proxyProtocol !== "true"
	) {
		return false;
	}
	return (
		typeof caKeys === "string" &&
		caKeys.trim().length > 0 &&
		caKeys
			.split(/\r?\n/)
			.every((key) =>
				/^ssh-ed25519 [A-Za-z0-9+/]+={0,2}(?: [a-z0-9-]{1,16})?$/.test(key),
			)
	);
}

/** A service's volume mounts, short (`src:dst[:opts]`) or long syntax. */
function serviceMounts(service: YamlMapping): Array<{
	source: string;
	target: string;
}> {
	const volumes = service.volumes;
	if (!Array.isArray(volumes)) return [];
	const mounts: Array<{ source: string; target: string }> = [];
	for (const volume of volumes) {
		if (typeof volume === "string") {
			const [source = "", target = ""] = volume.split(":");
			mounts.push({ source: source.trim(), target: target.trim() });
			continue;
		}
		const mount = asMapping(volume);
		if (!mount) continue;
		mounts.push({
			source: textValue(mount.source),
			target: textValue(mount.target),
		});
	}
	return mounts;
}

/**
 * Whether a service is the dev box the platform can rely on.
 *
 * The certificate image is canonical only with all four markers, no
 * replacement entrypoint or profiles, no environment mapping, and every
 * required mount. The legacy image keeps its prior authorized-key binding and
 * mount checks.
 *
 * The launch form's `isPlatformDevBox` checks the same fields but treats an
 * empty `entrypoint` as unset; compose does not, so this one does not either.
 */
export function isCanonicalDevBoxService(service: unknown): boolean {
	const mapping = asMapping(service);
	if (!mapping || !isPinnedDevBoxImage(mapping.image)) return false;
	if (!hasDevBoxMarkers(mapping)) return false;
	if (textValue(mapping.image) === DEV_BOX_IMAGE) {
		return isCanonicalCertificateDevBoxService(mapping);
	}
	if (!isEntrypointUnset(mapping.entrypoint)) return false;
	for (const field of DEV_BOX_DISQUALIFYING_FIELDS) {
		if (!isBlank(mapping[field])) return false;
	}
	if (!bindsAuthorizedKeys(mapping)) return false;
	const mounts = serviceMounts(mapping);
	return LEGACY_DEV_BOX_REQUIRED_MOUNTS.every(([source, target]) =>
		mounts.some((mount) => mount.source === source && mount.target === target),
	);
}

/** Whether any service in the compose is the canonical dev box. */
function hasCanonicalDevBox(services: YamlMapping): boolean {
	return Object.values(services).some(isCanonicalDevBoxService);
}

/** Whether the compose contains the canonical certificate-only template. */
export function composeHasCanonicalCertificateDevBox(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		if (!services) return false;
		return Object.values(services).some((service) => {
			const mapping = asMapping(service);
			return (
				mapping !== undefined &&
				textValue(mapping.image) === DEV_BOX_IMAGE &&
				!Object.hasOwn(mapping, "environment") &&
				isCanonicalDevBoxService(mapping)
			);
		});
	} catch {
		return false;
	}
}

/**
 * Whether the compose already declares a usable dev box service.
 *
 * Detection never breaks a write path: a file the parser rejects (or that has
 * no `services` mapping) simply has no dev box. Injection is the one place that
 * reports those files, and it does so with a readable error.
 */
export function composeHasDevBox(composeYaml: string): boolean {
	try {
		const services = composeServices(composeYaml);
		return services ? hasCanonicalDevBox(services) : false;
	} catch {
		return false;
	}
}

/**
 * The compose an argument holds.
 *
 * `--app-compose` passes a whole AppCompose JSON document, whose compose lives
 * in `docker_compose_file`; every other argument is the compose itself. Trying
 * JSON first is safe: a compose that happens to be valid JSON but carries no
 * `docker_compose_file` comes back unchanged.
 */
export function unwrapAppCompose(payload: string): string {
	let parsed: unknown;
	try {
		parsed = JSON.parse(payload);
	} catch {
		return payload;
	}
	const compose = asMapping(parsed)?.docker_compose_file;
	return typeof compose === "string" ? compose : payload;
}

/**
 * Whether a payload carries the platform's dev-box markers.
 *
 * Any service with `privileged: true` and the three `host` namespaces matches,
 * regardless of its image, volume names or environment. This broad check keeps
 * legacy and custom dev-box services from receiving an injected duplicate;
 * `composeHasDevBox` above remains strict about the service the CLI authors.
 *
 * Accepts an AppCompose JSON document as well as a compose file.
 */
export function composeHasDevBoxMarkers(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		if (!services) return false;
		return Object.values(services).some((service) => {
			const mapping = asMapping(service);
			return mapping !== undefined && hasDevBoxMarkers(mapping);
		});
	} catch {
		return false;
	}
}

/**
 * The certificate dev box with CA keys, the platform's or the user's. Looser than
 * the canonical check: a hand-edited service still has a CA worth keeping.
 */
function isCertificateDevBoxWithCa(service: unknown): boolean {
	const mapping = asMapping(service);
	return (
		mapping !== undefined &&
		textValue(mapping.image) === DEV_BOX_IMAGE &&
		hasDevBoxMarkers(mapping) &&
		serviceEnvironment(mapping).some(
			(entry) => entry.name === "SSH_USER_CA_KEYS" && Boolean(entry.value),
		)
	);
}

/** Whether a payload has a service on the certificate dev box. */
export function composeHasCertificateDevBox(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		return Object.values(services ?? {}).some((service) => {
			const mapping = asMapping(service);
			return (
				textValue(mapping?.image) === DEV_BOX_IMAGE &&
				isCanonicalDevBoxService(mapping)
			);
		});
	} catch {
		return false;
	}
}

/** A dev box on the dev-box image, from before the certificate build. */
function isLegacyDevBoxService(service: unknown): boolean {
	const mapping = asMapping(service);
	return (
		mapping !== undefined &&
		hasDevBoxMarkers(mapping) &&
		usesDevBoxRepository(mapping.image) &&
		textValue(mapping.image) !== DEV_BOX_IMAGE
	);
}

/** Whether a payload carries a dev box from before the certificate build. */
export function composeHasLegacyDevBox(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		return Object.values(services ?? {}).some(isLegacyDevBoxService);
	} catch {
		return false;
	}
}

/** The named volumes a service mounts; bind paths are left out. */
function namedVolumeMounts(service: unknown): string[] {
	const mapping = asMapping(service);
	if (!mapping) return [];
	return serviceMounts(mapping)
		.map((mount) => mount.source)
		.filter((source) => source !== "" && !/^[./~$]/.test(source));
}

/**
 * Refuse to carry a dev box whose volumes the local compose uses for something
 * else: its `/root` would become that data, or lose its own definition.
 */
function assertNoVolumeConflict(
	serviceName: string,
	mounted: ReadonlySet<string>,
	localCompose: string,
	deployedVolumes: YamlMapping,
): void {
	const usedLocally = new Set(
		Object.values(composeServices(localCompose) ?? {}).flatMap(
			namedVolumeMounts,
		),
	);
	const localVolumes = asMapping(
		asMapping(parseCompose(localCompose))?.volumes,
	);
	for (const volume of mounted) {
		const redefined =
			localVolumes !== undefined &&
			Object.hasOwn(localVolumes, volume) &&
			!(
				Object.hasOwn(deployedVolumes, volume) &&
				isDeepStrictEqual(
					localVolumes[volume] ?? {},
					deployedVolumes[volume] ?? {},
				)
			);
		if (usedLocally.has(volume) || redefined) {
			throw new Error(
				`Cannot keep the CVM's dev box service "${serviceName}": your compose already uses the volume "${volume}". Rename your volume, or add the dev box service to your compose yourself, then retry.`,
			);
		}
	}
}

/**
 * The local compose with the deployed dev box added as it is, so an update does
 * not change who can sign in by itself: a legacy box keeps plain keys, and a
 * certificate box keeps its CA keys. `upgrade` carries nothing.
 *
 * Undefined when there is nothing to carry, or the local compose already has a
 * service on the dev-box image.
 */
export function carryDeployedDevBox(
	composeYaml: string,
	deployedYaml: string,
	upgrade = false,
): string | undefined {
	const isCarried = (service: unknown) =>
		!upgrade &&
		(isLegacyDevBoxService(service) || isCertificateDevBoxWithCa(service));
	const deployedServices = Object.entries(
		composeServices(deployedYaml) ?? {},
	).filter(([, service]) => isCarried(service));
	if (deployedServices.length === 0) return undefined;
	const local = composeServices(composeYaml);
	if (
		Object.values(local ?? {}).some((service) =>
			usesDevBoxRepository(asMapping(service)?.image),
		)
	) {
		return undefined;
	}

	const deployed = asMapping(parseCompose(deployedYaml));
	const volumes = asMapping(deployed?.volumes) ?? {};
	let compose = composeYaml;
	for (const [name, service] of deployedServices) {
		const mapping = asMapping(service) ?? {};
		const mounted = new Set(namedVolumeMounts(mapping));
		assertNoVolumeConflict(name, mounted, composeYaml, volumes);
		compose = insertComposeService(compose, {
			name,
			service: mapping,
			volumes: Object.fromEntries(
				Object.entries(volumes).filter(([volume]) => mounted.has(volume)),
			),
		});
	}
	return compose;
}

/** The `SSH_USER_CA_KEYS` lines of every marked service. */
export function composeSshUserCaKeys(payload: string): string[] {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		return Object.values(services ?? {}).flatMap((service) => {
			const mapping = asMapping(service);
			if (!mapping || !hasDevBoxMarkers(mapping)) return [];
			return serviceEnvironment(mapping)
				.filter((entry) => entry.name === "SSH_USER_CA_KEYS")
				.flatMap((entry) => entry.value?.split(/\r?\n/) ?? [])
				.filter((line) => line.trim().length > 0);
		});
	} catch {
		return [];
	}
}

/** Whether a marked service uses certificate-mode SSH. */
export function composeHasSshUserCaKeys(payload: string): boolean {
	return composeSshUserCaKeys(payload).length > 0;
}

/**
 * Whether a payload has the dev box as Phala Cloud sets it up: the certificate
 * service with both the CA keys and the PROXY protocol setting.
 */
export function composeHasPlatformCaDevBox(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		return Object.values(services ?? {}).some((service) => {
			const mapping = asMapping(service);
			const environment = asMapping(mapping?.environment);
			return (
				mapping !== undefined &&
				textValue(mapping.image) === DEV_BOX_IMAGE &&
				environment?.SSH_PROXY_PROTOCOL === "true" &&
				isCanonicalDevBoxService(mapping)
			);
		});
	} catch {
		return false;
	}
}

/**
 * Refuse a compose the CLI cannot extend unambiguously, and report whether it
 * already carries a canonical dev box (nothing left to do then).
 *
 * Only a service that is already a canonical dev box is accepted as "done".
 * Anything close to it — the dev-box image without the markers, the `dev-box`
 * name for something else, or the four markers on another image — is a
 * conflict: the backend would read it as the dev box, or the two boxes would
 * fight over the same host network and volume names.
 */
function checkDevBoxCompose(composeYaml: string): boolean {
	let services: YamlMapping | undefined;
	try {
		services = composeServices(composeYaml);
	} catch (error) {
		throw new Error(
			`Cannot add the dev box to this docker compose file: it is not valid YAML. ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (!services) {
		throw new Error(
			"Cannot add the dev box to this docker compose file: it has no top-level services section.",
		);
	}
	if (hasCanonicalDevBox(services)) return true;

	const markers = DEV_BOX_MARKERS.map(
		([key, value]) => `${key}: ${value}`,
	).join(", ");
	for (const [name, service] of Object.entries(services)) {
		const mapping = asMapping(service) ?? {};
		if (usesDevBoxRepository(mapping.image)) {
			throw new Error(
				`Service "${name}" uses the dev-box image but is not configured as the dev box. Set ${markers} on it, or rename it.`,
			);
		}
		if (name === DEV_BOX_SERVICE_NAME) {
			throw new Error(
				`Service "${name}" is not a dev box: it must use the image ${DEV_BOX_IMAGE}. Rename it, or make it the dev box.`,
			);
		}
		if (hasDevBoxMarkers(mapping)) {
			throw new Error(
				`Service "${name}" already sets ${markers}, which Phala Cloud reads as the dev box. Remove those keys from it, or use the image ${DEV_BOX_IMAGE}.`,
			);
		}
	}
	return false;
}

/** The certificate-only service the CLI adds, as a compose service mapping. */
function devBoxService(): Record<string, unknown> {
	return {
		...CERTIFICATE_DEV_BOX_SERVICE,
		volumes: [...CERTIFICATE_DEV_BOX_VOLUMES],
	};
}

/**
 * Return the compose with the canonical dev box service added.
 *
 * Idempotent: a compose that already carries a canonical dev box is returned
 * untouched, however it was written (anchors, merge keys and flow mappings
 * included). Anything the CLI would have to overwrite or guess about throws
 * instead, and so does YAML the parser rejects — a compose the CLI cannot read
 * is never a compose to add a second dev box to.
 *
 * A compose that already uses either of the dev box's volume names would hand
 * it somebody else's data, so that is a conflict rather than a merge.
 */
export function injectDevBoxService(composeYaml: string): string {
	if (checkDevBoxCompose(composeYaml)) return composeYaml;

	const declared = declaredVolumeNames(composeYaml);
	const conflict = DEV_BOX_VOLUME_NAMES.find((name) => declared.includes(name));
	if (conflict !== undefined) {
		throw new Error(
			`The compose already declares a top-level volume named "${conflict}", which the dev box needs for its own data. Rename it before deploying with --dev-os.`,
		);
	}

	return insertComposeService(composeYaml, {
		name: DEV_BOX_SERVICE_NAME,
		service: devBoxService(),
		volumes: Object.fromEntries(DEV_BOX_VOLUME_NAMES.map((name) => [name, {}])),
	});
}

/**
 * Add the certificate dev box, replacing a legacy one the compose still has.
 *
 * The service keeps its name, so references to it still resolve.
 */
export function upgradeDevBoxService(composeYaml: string): string {
	let services: YamlMapping | undefined;
	try {
		services = composeServices(composeYaml);
	} catch {
		// Injection reports a file it cannot read.
		return injectDevBoxService(composeYaml);
	}
	const entries = Object.entries(services ?? {});
	// A legacy box, or a certificate box with its own environment: both go back
	// to the platform template.
	const legacy = entries.find(
		([, service]) =>
			isLegacyDevBoxService(service) || isCertificateDevBoxWithCa(service),
	);
	if (!legacy) return injectDevBoxService(composeYaml);

	const [name, service] = legacy;
	const others = entries.filter(([other]) => other !== name);
	const owned = new Set(namedVolumeMounts(service));
	const usedElsewhere = new Set(
		others.flatMap(([, other]) => namedVolumeMounts(other)),
	);
	const declared = declaredVolumeNames(composeYaml);
	const conflict = DEV_BOX_VOLUME_NAMES.find(
		(volume) =>
			usedElsewhere.has(volume) ||
			(declared.includes(volume) && !owned.has(volume)),
	);
	const secondDevBox = others.some(
		([, other]) =>
			hasDevBoxMarkers(asMapping(other) ?? {}) ||
			usesDevBoxRepository(asMapping(other)?.image),
	);
	if (conflict !== undefined || secondDevBox) {
		throw new Error(
			`Cannot upgrade the dev box service "${name}" in place. Remove it and the volumes it shares with the certificate dev box (${DEV_BOX_VOLUME_NAMES.join(", ")}) from your compose, or rename your own, then retry.`,
		);
	}

	return replaceComposeService(composeYaml, {
		name,
		service: devBoxService(),
		volumes: Object.fromEntries(
			DEV_BOX_VOLUME_NAMES.map((volume) => [volume, {}]),
		),
	});
}

const SSH_CA_LINE = /^ssh-ed25519 ([A-Za-z0-9+/]+={0,2})(?:\s+(.*))?$/;

/**
 * The CA public keys `--ssh-ca` names: a literal key, or a file with one per
 * line. Errors never repeat the content, which may be a private key.
 */
export function readSshCaKeys(value: string): string[] {
	let content = value;
	if (!value.trim().startsWith("ssh-") && !value.includes("PRIVATE KEY")) {
		const file = value.startsWith("~/")
			? path.join(os.homedir(), value.slice(2))
			: value;
		try {
			content = fs.readFileSync(file, "utf8");
		} catch {
			throw new Error(`--ssh-ca: cannot read the file ${value}`);
		}
	}
	if (content.includes("PRIVATE KEY")) {
		throw new Error(
			"--ssh-ca got a private key. Pass the CA's public key (the .pub file).",
		);
	}

	const keys: string[] = [];
	for (const [index, raw] of content.split(/\r?\n/).entries()) {
		const line = raw.trim();
		if (line === "" || line.startsWith("#")) continue;
		const [, blob, comment] = SSH_CA_LINE.exec(line) ?? [];
		if (!blob || !sshKeyFingerprint(`ssh-ed25519 ${blob}`)) {
			throw new Error(
				`--ssh-ca: line ${index + 1} is not an ssh-ed25519 public key.`,
			);
		}
		// The dev box check takes only a short plain comment.
		const keep = comment && /^[a-z0-9-]{1,16}$/.test(comment);
		keys.push(`ssh-ed25519 ${blob}${keep ? ` ${comment}` : ""}`);
	}
	if (keys.length === 0) {
		throw new Error("--ssh-ca: no ssh-ed25519 public key found.");
	}
	return keys;
}

/** Whether a dev box in the payload expects the PROXY header on port 22. */
function composeUsesProxyProtocol(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		return Object.values(services ?? {}).some((service) => {
			const mapping = asMapping(service);
			return (
				mapping !== undefined &&
				hasDevBoxMarkers(mapping) &&
				serviceEnvironment(mapping).some(
					(entry) =>
						entry.name === "SSH_PROXY_PROTOCOL" && entry.value === "true",
				)
			);
		});
	} catch {
		return false;
	}
}

/**
 * Point the certificate dev box at the caller's CA. A service with its own
 * environment is left alone by Phala Cloud, so the box trusts only these keys.
 *
 * A PROXY protocol setting already on the box stays: the CVM's port policy
 * sends the PROXY header for it.
 */
export function setDevBoxSshCa(
	composeYaml: string,
	caKeys: readonly string[],
	deployedCompose?: string,
): string {
	const boxes = Object.entries(composeServices(composeYaml) ?? {}).filter(
		([, service]) => {
			const mapping = asMapping(service);
			return (
				isCertificateDevBoxWithCa(mapping) ||
				(textValue(mapping?.image) === DEV_BOX_IMAGE &&
					isCanonicalDevBoxService(mapping))
			);
		},
	);
	if (boxes.length !== 1) {
		throw new Error(
			"--ssh-ca needs exactly one certificate dev box in the compose. To move a legacy dev box to it, pass --dev --upgrade-dev-box.",
		);
	}

	const [name, service] = boxes[0];
	const mapping = asMapping(service) ?? {};
	const proxy =
		asMapping(mapping.environment)?.SSH_PROXY_PROTOCOL === "true" ||
		(deployedCompose !== undefined &&
			composeUsesProxyProtocol(deployedCompose));
	return replaceComposeService(composeYaml, {
		name,
		service: {
			...mapping,
			environment: {
				SSH_USER_CA_KEYS: caKeys.join("\n"),
				...(proxy ? { SSH_PROXY_PROTOCOL: "true" } : {}),
			},
		},
		volumes: {},
	});
}

/**
 * The compose with the deployed dev box's environment on a local certificate
 * box that has none. Sent without one, Phala Cloud would add its own CA and
 * replace whoever the box trusts now.
 */
export function keepDeployedDevBoxEnvironment(
	composeYaml: string,
	deployedYaml: string,
): string {
	if (!composeHasCertificateDevBox(composeYaml)) return composeYaml;
	const deployed = Object.values(composeServices(deployedYaml) ?? {}).find(
		isCertificateDevBoxWithCa,
	);
	const local = Object.entries(composeServices(composeYaml) ?? {}).find(
		([, service]) => {
			const mapping = asMapping(service);
			return (
				textValue(mapping?.image) === DEV_BOX_IMAGE &&
				!Object.hasOwn(mapping ?? {}, "environment") &&
				isCanonicalDevBoxService(mapping)
			);
		},
	);
	if (!deployed || !local) return composeYaml;

	const [name, service] = local;
	return replaceComposeService(composeYaml, {
		name,
		service: {
			...asMapping(service),
			environment: asMapping(deployed)?.environment,
		},
		volumes: {},
	});
}

/** Whether Phala Cloud would add its own CA to a dev box in the compose. */
export function composeAwaitsPlatformCa(payload: string): boolean {
	try {
		const services = composeServices(unwrapAppCompose(payload));
		return Object.values(services ?? {}).some((service) => {
			const mapping = asMapping(service);
			return (
				mapping !== undefined &&
				textValue(mapping.image) === DEV_BOX_IMAGE &&
				!Object.hasOwn(mapping, "environment") &&
				isCanonicalDevBoxService(mapping)
			);
		});
	} catch {
		return false;
	}
}

/** The OS a CVM payload reports, under the name the API gave it. */
function readCvmImage(cvm: unknown) {
	const record = asMapping(cvm);
	const os = asMapping(record?.os);
	const name = textValue(os?.name) || textValue(record?.base_image);
	const isDev = os?.is_dev === true || DEV_IMAGE_NAME.test(name);
	return { name, version: textValue(os?.version), isDev };
}

/** Whether a CVM runs a dev OS image. */
export function runsDevOsImage(cvm: unknown): boolean {
	return readCvmImage(cvm).isDev;
}

/**
 * The OS image of a CVM that cannot run the certificate dev box: a dev OS
 * image, or a release below dstack 0.6. Undefined when it can, or is unknown.
 */
export function imageWithoutDevBoxSupport(cvm: unknown): string | undefined {
	const image = readCvmImage(cvm);
	const version = parseImageVersion(image.version || image.name);
	const unsupported =
		image.isDev ||
		(version !== undefined &&
			compareVersions(version, DEV_BOX_MIN_VERSION) < 0);
	return unsupported ? image.name || image.version : undefined;
}
