import { describe, expect, spyOn, test } from "bun:test";
import { logger } from "@/src/utils/logger";
import type { CvmSshKey } from "@phala/cloud";
import {
	keyIds,
	keysToRevoke,
	printRestartHint,
	sameKeyIds,
} from "./authorized-set";
import { sshKeysRemoveCommandSchema } from "./remove/command";

const alice: CvmSshKey = {
	id: "sshkey_a",
	owner_user_id: "usr_a",
	owner_username: "alice",
	added_by_user_id: "usr_a",
	name: "laptop",
	public_key: "ssh-ed25519 AAAA",
	fingerprint: "SHA256:a",
	key_type: "ssh-ed25519",
};

const bob: CvmSshKey = {
	id: "sshkey_b",
	owner_user_id: "usr_b",
	owner_username: "bob",
	added_by_user_id: "usr_a",
	name: "work",
	public_key: "ssh-ed25519 BBBB",
	fingerprint: "SHA256:b",
	key_type: "ssh-ed25519",
};

describe("keysToRevoke", () => {
	test("drops every key owned by the nickname", () => {
		expect(keysToRevoke([alice, bob], "alice", undefined)).toEqual([alice]);
	});

	test("drops a key by id", () => {
		expect(keysToRevoke([alice, bob], undefined, "sshkey_b")).toEqual([bob]);
	});

	test("returns nothing when the nickname is not authorized", () => {
		expect(keysToRevoke([alice], "bob", undefined)).toEqual([]);
	});
});

describe("sameKeyIds", () => {
	test("ignores order", () => {
		expect(sameKeyIds(keyIds([alice, bob]), ["sshkey_b", "sshkey_a"])).toBe(
			true,
		);
	});
});

describe("printRestartHint", () => {
	const RESTARTING = "The CVM is being restarted.";
	const CUSTOM_CA =
		"This dev box trusts its own SSH CA; this key list does not control access.";
	const OWN_CA_ACCESS = "Access through the box's own CA is not affected.";

	const printed = (
		extra: Record<string, unknown>,
		applyNow: boolean,
	): string[] => {
		using info = spyOn(logger, "info").mockImplementation(() => {});
		printRestartHint({ keys: [], restart_required: false, ...extra }, applyNow);
		return info.mock.calls.map(([message]) => String(message));
	};

	test("says the CVM restarts when the server needs one", () => {
		expect(printed({ restart_required: true }, true)).toEqual([RESTARTING]);
	});

	test("prints the server's notice instead of a restart", () => {
		expect(
			printed({ apply_now_notice: "Certificates apply at once." }, true),
		).toEqual(["Certificates apply at once."]);
	});

	test.each([
		["null", { apply_now_notice: null }],
		["absent", {}],
	])("says the CVM restarts when the notice is %s", (_name, extra) => {
		expect(printed(extra, true)).toEqual([RESTARTING]);
	});

	test("says the key list does not control a custom CA box", () => {
		expect(printed({ ssh_access_mode: "custom_ca" }, false)).toEqual([
			CUSTOM_CA,
		]);
	});

	test("says access through the box's own CA stays", () => {
		expect(
			printed({ ssh_access_mode: "certificate", has_custom_ca: true }, false),
		).toEqual([OWN_CA_ACCESS]);
	});
});

describe("sshKeysRemoveCommandSchema keyId", () => {
	test("allows an omitted keyId and rejects a numeric keyId", () => {
		expect(sshKeysRemoveCommandSchema.safeParse({}).success).toBe(true);
		expect(sshKeysRemoveCommandSchema.safeParse({ keyId: 123 }).success).toBe(
			false,
		);
	});
});
