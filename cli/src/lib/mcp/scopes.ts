/**
 * Which tools a credential can call.
 *
 * The Phala Cloud OpenAPI document lists the scopes each operation needs
 * (`x-token-scopes`, `x-token-field-scopes`, `x-token-scopes-denied`). A
 * credential's scopes come from `GET /auth/credential`. The server stays the
 * authority: this only decides what to show the agent.
 */

import type { CredentialInfo } from "@phala/cloud";

export const DEFAULT_OPENAPI_URL = "https://docs.phala.com/openapi.json";

const OPENAPI_TIMEOUT_MS = 10_000;
const HTTP_METHODS = ["get", "put", "post", "delete", "patch"] as const;

export interface OperationScopes {
	/** Scopes the credential must hold, all of them. */
	readonly scopes: readonly string[];
	/** Extra scopes needed when the named body field is sent. */
	readonly fieldScopes: Readonly<Record<string, readonly string[]>>;
	/** A scoped credential can never call the operation. */
	readonly denied: boolean;
}

/** Operations by `METHOD /path/template`, with the API prefix removed. */
export type ScopeCatalog = ReadonlyMap<string, OperationScopes>;

export function operationKey(method: string, path: string): string {
	return `${method.toUpperCase()} ${path}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];
}

/** Read the scope extensions of an OpenAPI document. */
export function parseScopeCatalog(document: unknown): ScopeCatalog {
	const catalog = new Map<string, OperationScopes>();
	if (!isRecord(document) || !isRecord(document.paths)) return catalog;
	for (const [rawPath, item] of Object.entries(document.paths)) {
		if (!isRecord(item)) continue;
		const path = rawPath.replace(/^\/api\/v1(?=\/)/, "");
		for (const method of HTTP_METHODS) {
			const operation = item[method];
			if (!isRecord(operation)) continue;
			const fieldScopes: Record<string, readonly string[]> = {};
			if (isRecord(operation["x-token-field-scopes"])) {
				for (const [field, scopes] of Object.entries(
					operation["x-token-field-scopes"],
				)) {
					fieldScopes[field] = stringList(scopes);
				}
			}
			catalog.set(operationKey(method, path), {
				scopes: stringList(operation["x-token-scopes"]),
				fieldScopes,
				denied: operation["x-token-scopes-denied"] === true,
			});
		}
	}
	return catalog;
}

/**
 * Whether the document says anything about scopes. A document published before
 * the API enforces scopes has none, and then nothing can be filtered.
 */
export function catalogHasScopes(catalog: ScopeCatalog): boolean {
	for (const operation of catalog.values()) {
		if (
			operation.denied ||
			operation.scopes.length > 0 ||
			Object.keys(operation.fieldScopes).length > 0
		) {
			return true;
		}
	}
	return false;
}

export async function loadScopeCatalog(
	url: string,
	fetchImpl: typeof fetch = fetch,
): Promise<ScopeCatalog> {
	const response = await fetchImpl(url, {
		signal: AbortSignal.timeout(OPENAPI_TIMEOUT_MS),
		headers: { Accept: "application/json" },
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	return parseScopeCatalog(await response.json());
}

export type ScopeAvailability = "allow" | "approve" | "unavailable";

/** `write` covers `read` of the same group; any other scope covers only itself. */
function covers(held: string, needed: string): boolean {
	if (held === needed) return true;
	const [heldGroup, heldLevel] = held.split(":");
	const [neededGroup, neededLevel] = needed.split(":");
	return (
		heldGroup === neededGroup && heldLevel === "write" && neededLevel === "read"
	);
}

/** How the credential can use one scope: freely, after approval, or not at all. */
export function scopeAvailability(
	credential: CredentialInfo,
	needed: string,
): ScopeAvailability {
	if (credential.scope_mode !== "scoped") return "allow";
	if (
		credential.scopes.some((s) => s.mode === "allow" && covers(s.scope, needed))
	) {
		return "allow";
	}
	if (
		credential.scopes.some(
			(s) => s.mode === "approve" && covers(s.scope, needed),
		)
	) {
		return "approve";
	}
	return "unavailable";
}

/**
 * How the credential can use an operation. Without catalog data for it the
 * operation is shown as free to use, and the API decides on the call.
 */
export function operationAvailability(
	credential: CredentialInfo,
	operation: OperationScopes | undefined,
): ScopeAvailability {
	if (!operation || credential.scope_mode !== "scoped") return "allow";
	if (operation.denied) return "unavailable";
	let result: ScopeAvailability = "allow";
	for (const needed of operation.scopes) {
		const availability = scopeAvailability(credential, needed);
		if (availability === "unavailable") return "unavailable";
		if (availability === "approve") result = "approve";
	}
	return result;
}

/** One line per body field that needs scopes beyond the operation's own. */
export function describeFieldScopes(
	credential: CredentialInfo,
	operation: OperationScopes | undefined,
): string[] {
	if (!operation || credential.scope_mode !== "scoped") return [];
	const lines: string[] = [];
	for (const [field, scopes] of Object.entries(operation.fieldScopes)) {
		const states = scopes.map((scope) => ({
			scope,
			availability: scopeAvailability(credential, scope),
		}));
		if (states.some((s) => s.availability === "unavailable")) {
			lines.push(
				`Do not set \`${field}\`: this credential lacks ${states
					.filter((s) => s.availability === "unavailable")
					.map((s) => s.scope)
					.join(", ")}.`,
			);
		} else if (states.some((s) => s.availability === "approve")) {
			lines.push(`Setting \`${field}\` needs human approval.`);
		}
	}
	return lines;
}
