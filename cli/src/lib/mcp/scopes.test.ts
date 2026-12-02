import { describe, expect, test } from "bun:test";
import type { CredentialInfo } from "@phala/cloud";
import {
	catalogHasScopes,
	describeFieldScopes,
	operationAvailability,
	operationKey,
	parseScopeCatalog,
	scopeAvailability,
} from "./scopes";

function credential(
	scopes: Array<[string, "allow" | "approve"]>,
	scopeMode: "legacy" | "scoped" | null = "scoped",
): CredentialInfo {
	return {
		kind: "api_key",
		workspace_id: "ws_1",
		principal: { type: "member", id: "usr_1", name: "owner" },
		scope_mode: scopeMode,
		scopes: scopes.map(([scope, mode]) => ({ scope, mode })),
		admin: false,
	};
}

describe("parseScopeCatalog", () => {
	test("reads the scope extensions and drops the API prefix", () => {
		const catalog = parseScopeCatalog({
			paths: {
				"/api/v1/cvms/{cvm_id}": {
					get: { "x-token-scopes": ["cvms:read"] },
					patch: {
						"x-token-scopes": ["cvms:write"],
						"x-token-field-scopes": { encrypted_env: ["cvm_env:write"] },
					},
					parameters: [],
				},
				"/api/v1/admin/things": { get: { "x-token-scopes-denied": true } },
			},
		});

		expect(catalog.get(operationKey("GET", "/cvms/{cvm_id}"))).toEqual({
			scopes: ["cvms:read"],
			fieldScopes: {},
			denied: false,
		});
		expect(
			catalog.get(operationKey("PATCH", "/cvms/{cvm_id}"))?.fieldScopes,
		).toEqual({
			encrypted_env: ["cvm_env:write"],
		});
		expect(catalog.get(operationKey("GET", "/admin/things"))?.denied).toBe(
			true,
		);
	});

	test("tells a document without scope data from one with it", () => {
		const bare = parseScopeCatalog({ paths: { "/api/v1/cvms": { get: {} } } });
		expect(catalogHasScopes(bare)).toBe(false);
		expect(
			catalogHasScopes(
				parseScopeCatalog({
					paths: { "/cvms": { get: { "x-token-scopes": ["cvms:read"] } } },
				}),
			),
		).toBe(true);
	});
});

describe("scopeAvailability", () => {
	test("a write scope covers read of the same group only", () => {
		const held = credential([["cvms:write", "allow"]]);
		expect(scopeAvailability(held, "cvms:read")).toBe("allow");
		expect(scopeAvailability(held, "cvms:write")).toBe("allow");
		expect(scopeAvailability(held, "apps:read")).toBe("unavailable");
		expect(
			scopeAvailability(credential([["cvms:read", "allow"]]), "cvms:write"),
		).toBe("unavailable");
	});

	test("an allow grant wins over an approve grant that covers the same scope", () => {
		const held = credential([
			["cvms:write", "approve"],
			["cvms:read", "allow"],
		]);
		expect(scopeAvailability(held, "cvms:read")).toBe("allow");
		expect(scopeAvailability(held, "cvms:write")).toBe("approve");
	});

	test("a legacy key or a token without scope mode may use everything", () => {
		expect(
			scopeAvailability(credential([], "legacy"), "cvms_delete:write"),
		).toBe("allow");
		expect(scopeAvailability(credential([], null), "cvms_delete:write")).toBe(
			"allow",
		);
	});
});

describe("operationAvailability", () => {
	const operation = {
		scopes: ["cvms:write", "cvm_env:write"],
		fieldScopes: {},
		denied: false,
	};

	test("needs every scope of the operation", () => {
		expect(
			operationAvailability(credential([["cvms:write", "allow"]]), operation),
		).toBe("unavailable");
	});

	test("asks for approval when any needed scope is held in approve mode", () => {
		const held = credential([
			["cvms:write", "allow"],
			["cvm_env:write", "approve"],
		]);
		expect(operationAvailability(held, operation)).toBe("approve");
	});

	test("hides an operation a scoped key can never call", () => {
		expect(
			operationAvailability(credential([["cvms:write", "allow"]]), {
				scopes: [],
				fieldScopes: {},
				denied: true,
			}),
		).toBe("unavailable");
	});

	test("shows an operation the catalog does not know", () => {
		expect(operationAvailability(credential([]), undefined)).toBe("allow");
	});
});

describe("describeFieldScopes", () => {
	const operation = {
		scopes: ["cvms:write"],
		fieldScopes: {
			encrypted_env: ["cvm_env:write"],
			gpu_config: ["cvms:write"],
		},
		denied: false,
	};

	test("says which body fields need approval or are out of reach", () => {
		const notes = describeFieldScopes(
			credential([
				["cvms:write", "allow"],
				["cvm_env:write", "approve"],
			]),
			operation,
		);
		expect(notes).toEqual(["Setting `encrypted_env` needs human approval."]);

		expect(
			describeFieldScopes(credential([["cvms:write", "allow"]]), operation),
		).toEqual([
			"Do not set `encrypted_env`: this credential lacks cvm_env:write.",
		]);
	});
});
