import {
	afterEach,
	beforeEach,
	describe,
	expect,
	mock,
	setSystemTime,
	spyOn,
	test,
} from "bun:test";
import * as realCloud from "@phala/cloud";
import { base } from "viem/chains";
import { dispatchCommand } from "../../src/core/dispatcher";
import { CommandRegistry } from "../../src/core/registry";
import {
	normalizeDeviceId,
	isValidDeviceId,
	isAppAllowlistIdentifier,
	normalizeAllowlistAppId,
	txExplorerUrl,
	resolveAllowAnyFlag,
	resolveToggleAllowAny,
	buildAlreadyAllowedSet,
	allowDevicesCommands,
} from "../../src/commands/allow-devices/index";
import {
	allowDevicesAddMeta,
	allowDevicesAddSchema,
	allowDevicesRemoveMeta,
	allowDevicesRemoveSchema,
	epochOption,
} from "../../src/commands/allow-devices/command";

// ── normalizeDeviceId ───────────────────────────────────────────────

describe("normalizeDeviceId", () => {
	const SAMPLE =
		"aaBBccDDee112233445566778899AABBCCDDEEFF0011223344556677889900AA";

	test("adds 0x prefix when missing", () => {
		expect(normalizeDeviceId(SAMPLE)).toBe(`0x${SAMPLE.toLowerCase()}`);
	});

	test("keeps 0x prefix when present", () => {
		expect(normalizeDeviceId(`0x${SAMPLE}`)).toBe(`0x${SAMPLE.toLowerCase()}`);
	});

	test("lowercases mixed-case input", () => {
		const mixed = `0x${"AA".repeat(32)}`;
		expect(normalizeDeviceId(mixed)).toBe(`0x${"aa".repeat(32)}`);
	});

	test("already-normalized value is unchanged", () => {
		const normalized = `0x${"ab".repeat(32)}`;
		expect(normalizeDeviceId(normalized)).toBe(normalized);
	});
});

// ── isValidDeviceId ─────────────────────────────────────────────────

describe("isValidDeviceId", () => {
	test("accepts 64 hex chars without prefix", () => {
		expect(isValidDeviceId("a".repeat(64))).toBe(true);
	});

	test("accepts 0x + 64 hex chars", () => {
		expect(isValidDeviceId(`0x${"b".repeat(64)}`)).toBe(true);
	});

	test("rejects short hex", () => {
		expect(isValidDeviceId("0xaabb")).toBe(false);
	});

	test("rejects non-hex characters", () => {
		expect(isValidDeviceId(`0x${"g".repeat(64)}`)).toBe(false);
	});

	test("rejects empty string", () => {
		expect(isValidDeviceId("")).toBe(false);
	});

	test("rejects node name", () => {
		expect(isValidDeviceId("prod5")).toBe(false);
	});
});

// ── app identifier helpers ─────────────────────────────────────────

describe("isAppAllowlistIdentifier", () => {
	test("accepts raw 40-char hex app IDs", () => {
		expect(isAppAllowlistIdentifier("a".repeat(40))).toBe(true);
	});

	test("accepts app_-prefixed identifiers", () => {
		expect(isAppAllowlistIdentifier(`app_${"b".repeat(40)}`)).toBe(true);
	});

	test("rejects UUIDs", () => {
		expect(
			isAppAllowlistIdentifier("550e8400-e29b-41d4-a716-446655440000"),
		).toBe(false);
	});
});

describe("normalizeAllowlistAppId", () => {
	test("strips the app_ prefix", () => {
		expect(normalizeAllowlistAppId(`app_${"c".repeat(40)}`)).toBe(
			"c".repeat(40),
		);
	});

	test("lowercases hex app IDs", () => {
		expect(normalizeAllowlistAppId(`app_${"AB".repeat(20)}`)).toBe(
			"ab".repeat(20),
		);
	});

	test("keeps non-hex prefixed identifiers unchanged after prefix removal", () => {
		expect(normalizeAllowlistAppId("app_custom-id")).toBe("custom-id");
	});
});

// ── txExplorerUrl ───────────────────────────────────────────────────

describe("txExplorerUrl", () => {
	const chainWithExplorer = {
		blockExplorers: { default: { url: "https://basescan.org" } },
	} as Parameters<typeof txExplorerUrl>[0];

	const chainWithoutExplorer = {} as Parameters<typeof txExplorerUrl>[0];

	test("returns full URL for chain with block explorer", () => {
		expect(txExplorerUrl(chainWithExplorer, "0xabc")).toBe(
			"https://basescan.org/tx/0xabc",
		);
	});

	test("returns null when txHash is undefined", () => {
		expect(txExplorerUrl(chainWithExplorer, undefined)).toBeNull();
	});

	test("returns null when chain has no block explorer", () => {
		expect(txExplorerUrl(chainWithoutExplorer, "0xabc")).toBeNull();
	});
});

// ── resolveAllowAnyFlag ─────────────────────────────────────────────

describe("resolveAllowAnyFlag", () => {
	test("returns true when --enable is set", () => {
		expect(resolveAllowAnyFlag({ enable: true })).toBe(true);
	});

	test("returns false when --disable is set", () => {
		expect(resolveAllowAnyFlag({ disable: true })).toBe(false);
	});

	test("returns null when neither flag is set (prevents silent default)", () => {
		expect(resolveAllowAnyFlag({})).toBeNull();
	});

	test("returns null when both flags are set (conflict)", () => {
		expect(resolveAllowAnyFlag({ enable: true, disable: true })).toBeNull();
	});

	test("returns null when both flags are false/undefined", () => {
		expect(resolveAllowAnyFlag({ enable: false, disable: false })).toBeNull();
	});
});

// ── resolveToggleAllowAny ───────────────────────────────────────────

describe("resolveToggleAllowAny", () => {
	test("force enable overrides current state", () => {
		expect(
			resolveToggleAllowAny({
				enable: true,
				currentValue: false,
			}),
		).toBe(true);
	});

	test("force disable overrides current state", () => {
		expect(
			resolveToggleAllowAny({
				disable: true,
				currentValue: true,
			}),
		).toBe(false);
	});

	test("toggles false to true", () => {
		expect(resolveToggleAllowAny({ currentValue: false })).toBe(true);
	});

	test("toggles true to false", () => {
		expect(resolveToggleAllowAny({ currentValue: true })).toBe(false);
	});

	test("treats null currentValue as false (toggles to true)", () => {
		expect(resolveToggleAllowAny({ currentValue: null })).toBe(true);
	});

	test("treats undefined currentValue as false (toggles to true)", () => {
		expect(resolveToggleAllowAny({ currentValue: undefined })).toBe(true);
	});

	test("returns null when both enable and disable are set (conflict)", () => {
		expect(
			resolveToggleAllowAny({
				enable: true,
				disable: true,
				currentValue: false,
			}),
		).toBeNull();
	});
});

// ── buildAlreadyAllowedSet ──────────────────────────────────────────

describe("buildAlreadyAllowedSet", () => {
	test("normalizes device IDs with 0x prefix", () => {
		const set = buildAlreadyAllowedSet([{ device_id: `0x${"AA".repeat(32)}` }]);
		expect(set.has(`0x${"aa".repeat(32)}`)).toBe(true);
	});

	test("normalizes device IDs without 0x prefix", () => {
		const set = buildAlreadyAllowedSet([{ device_id: "BB".repeat(32) }]);
		expect(set.has(`0x${"bb".repeat(32)}`)).toBe(true);
	});

	test("matches regardless of original casing", () => {
		const id = "aaBBccDD".repeat(8);
		const set = buildAlreadyAllowedSet([{ device_id: id }]);
		// The normalized form should be lowercase with 0x prefix
		expect(set.has(normalizeDeviceId(id))).toBe(true);
		// Direct lowercase comparison
		expect(set.has(`0x${id.toLowerCase()}`)).toBe(true);
	});

	test("handles empty array", () => {
		const set = buildAlreadyAllowedSet([]);
		expect(set.size).toBe(0);
	});

	test("deduplicates same device ID in different formats", () => {
		const raw = "cc".repeat(32);
		const set = buildAlreadyAllowedSet([
			{ device_id: raw },
			{ device_id: `0x${raw}` },
			{ device_id: raw.toUpperCase() },
		]);
		expect(set.size).toBe(1);
	});
});

// ── epoch option ────────────────────────────────────────────────────

describe("allow-devices epoch option", () => {
	test("add accepts an explicit epoch", () => {
		const parsed = allowDevicesAddSchema.parse({
			cvm: "app_abc123",
			epoch: 2,
		});
		expect(parsed.epoch).toBe(2);
	});

	test("remove accepts an explicit epoch", () => {
		const parsed = allowDevicesRemoveSchema.parse({
			cvm: "app_abc123",
			epoch: 0,
		});
		expect(parsed.epoch).toBe(0);
	});

	test("epoch is optional on both commands", () => {
		expect(allowDevicesAddSchema.parse({ cvm: "app_abc123" }).epoch).toBe(
			undefined,
		);
		expect(allowDevicesRemoveSchema.parse({ cvm: "app_abc123" }).epoch).toBe(
			undefined,
		);
	});

	test("rejects negative epochs", () => {
		expect(
			allowDevicesAddSchema.safeParse({ cvm: "app_abc123", epoch: -1 }).success,
		).toBe(false);
		expect(
			allowDevicesRemoveSchema.safeParse({ cvm: "app_abc123", epoch: -1 })
				.success,
		).toBe(false);
	});

	test("rejects non-integer epochs", () => {
		expect(
			allowDevicesAddSchema.safeParse({ cvm: "app_abc123", epoch: 1.5 })
				.success,
		).toBe(false);
	});

	test("the --epoch flag targets the schema field", () => {
		expect(epochOption.name).toBe("epoch");
		expect(epochOption.type).toBe("number");
		expect(epochOption.target).toBe("epoch");
		expect(Object.keys(allowDevicesAddSchema.shape)).toContain(
			epochOption.target,
		);
		expect(Object.keys(allowDevicesRemoveSchema.shape)).toContain(
			epochOption.target,
		);
	});

	test("add/remove metadata expose the --epoch option", () => {
		for (const meta of [allowDevicesAddMeta, allowDevicesRemoveMeta]) {
			const names = (meta.options ?? []).map((option) => option.name);
			expect(names).toContain("epoch");
		}
	});
});

// ── --json output and --wait ────────────────────────────────────────

const APP_CONTRACT = `0x${"cd".repeat(20)}`;
const DEVICE_ID = `0x${"11".repeat(32)}`;
const TX_HASH = `0x${"ab".repeat(32)}`;
const POLL_INTERVAL_MS = 2_000;

type ChainState = { allowAnyDevice: boolean; listed: boolean };

// One entry per on-chain read; the last entry repeats.
let chainStates: (ChainState | Error)[] = [];

const readChain = mock((args: { deviceIds: string[] }) => {
	const state = chainStates.length > 1 ? chainStates.shift() : chainStates[0];
	if (!state || state instanceof Error) return Promise.reject(state);
	return Promise.resolve({
		owner: "0x0000000000000000000000000000000000000001",
		allowAnyDevice: state.allowAnyDevice,
		devices: state.listed ? args.deviceIds : [],
	});
});

const written = () =>
	Promise.resolve({
		success: true as const,
		data: { transactionHash: TX_HASH },
	});

// Only the chain and the Cloud API are replaced.
mock.module("@phala/cloud", () => ({
	...realCloud,
	SUPPORTED_CHAINS: { 8453: base },
	resolveAppEpochPlan: () => Promise.resolve({ kind: "legacy" }),
	safeGetAppDeviceAllowlist: () =>
		Promise.resolve({
			success: true,
			data: {
				is_onchain_kms: true,
				chain_id: 8453,
				app_contract_address: APP_CONTRACT,
				devices: [],
			},
		}),
	safeAddDevice: written,
	safeRemoveDevice: written,
	safeSetAllowAnyDevice: written,
	getAllowedDevices: readChain,
}));

mock.module("@/src/lib/client", () => ({
	getClient: () => Promise.resolve({}),
}));

async function runCli(argv: string[]) {
	const registry = new CommandRegistry();
	for (const command of allowDevicesCommands.commands) {
		registry.registerCommand(command);
	}
	const output = { stdout: "", stderr: "" };
	const capture = (name: "stdout" | "stderr") =>
		({
			write: (chunk: string) => {
				output[name] += chunk;
				return true;
			},
			isTTY: false,
		}) as unknown as NodeJS.WriteStream;
	// Progress lines go straight to process.stderr.
	const processStderr = spyOn(process.stderr, "write").mockImplementation(
		capture("stderr").write,
	);
	try {
		const code = await dispatchCommand({
			registry,
			argv: ["allow-devices", ...argv, "--private-key", `0x${"22".repeat(32)}`],
			executableName: "phala",
			version: "0.0.0",
			packageName: "phala",
			packageVersion: "0.0.0",
			runtime: "bun",
			cwd: process.cwd(),
			env: { PHALA_DISABLE_UPDATE_CHECK: "1" },
			stdout: capture("stdout"),
			stderr: capture("stderr"),
			stdin: process.stdin,
		});
		return { code, ...output };
	} finally {
		processStderr.mockRestore();
	}
}

const LISTED = { allowAnyDevice: false, listed: true };
const NOT_LISTED = { allowAnyDevice: false, listed: false };
const ANY_ON = { allowAnyDevice: true, listed: true };

const ADD = ["add", "app_test", DEVICE_ID];
const REMOVE = ["remove", "app_test", DEVICE_ID];
const ALLOW_ANY = ["allow-any", "app_test", "--enable"];

const deviceWrite = {
	"0": {
		deviceId: DEVICE_ID,
		txHash: TX_HASH,
		explorer: `https://basescan.org/tx/${TX_HASH}`,
	},
};
const ANY_DEVICE_WARNING =
	"allowAnyDevice is enabled — removed devices still appear as allowed. " +
	"Disable allow-any-device first if you want per-device enforcement.";

describe("allow-devices --json and --wait", () => {
	let timers: { mockRestore(): void };

	beforeEach(() => {
		readChain.mockClear();
		// Skip the poll interval and move the clock by the same amount, so the
		// wait deadline is reached without sleeping.
		const realSetTimeout = globalThis.setTimeout;
		timers = spyOn(globalThis, "setTimeout").mockImplementation(((
			callback: () => void,
			ms?: number,
		) => {
			if (ms !== POLL_INTERVAL_MS) return realSetTimeout(callback, ms);
			setSystemTime(new Date(Date.now() + ms));
			return realSetTimeout(callback, 0);
		}) as typeof setTimeout);
	});

	afterEach(() => {
		timers.mockRestore();
		setSystemTime();
	});

	// JSON.parse of the whole stream also proves there is exactly one document.
	async function runJson(argv: string[]) {
		const result = await runCli([...argv, "--json"]);
		expect(result.stderr).toBe("");
		return { code: result.code, output: JSON.parse(result.stdout) };
	}

	test.each([
		["add", ADD, [NOT_LISTED, LISTED], 2, deviceWrite],
		// The first read checks allow-any-device before the polling starts.
		["remove", REMOVE, [NOT_LISTED, LISTED, NOT_LISTED], 3, deviceWrite],
		[
			"allow-any",
			ALLOW_ANY,
			[NOT_LISTED, ANY_ON],
			2,
			{
				transactionHash: TX_HASH,
				explorer: `https://basescan.org/tx/${TX_HASH}`,
			},
		],
	])(
		"%s --wait reports success once the chain shows the change",
		async (_name, argv, states, reads, expected) => {
			chainStates = [...states];

			const { code, output } = await runJson([...argv, "--wait"]);

			expect(code).toBe(0);
			expect(output).toEqual({ success: true, ...expected });
			expect(readChain).toHaveBeenCalledTimes(reads);
		},
	);

	test.each([
		["add", ADD, NOT_LISTED, "Devices not observed on-chain within timeout."],
		["remove", REMOVE, LISTED, "Devices still appear on-chain after timeout."],
		[
			"allow-any",
			ALLOW_ANY,
			NOT_LISTED,
			"allowAnyDevice did not become true within timeout.",
		],
	])(
		"%s --wait fails when the chain does not change in time",
		async (_name, argv, state, error) => {
			chainStates = [state];

			const { code, output } = await runJson([...argv, "--wait"]);

			expect(code).toBe(1);
			expect(output).toEqual({ success: false, error });
		},
	);

	test.each([
		["add", ADD, 0],
		["remove", REMOVE, 1],
		["allow-any", ALLOW_ANY, 0],
	])(
		"%s without --wait returns without waiting for the chain",
		async (_name, argv, reads) => {
			chainStates = [NOT_LISTED];

			const { code, output } = await runJson(argv);

			expect(code).toBe(0);
			expect(output.success).toBe(true);
			expect(output.warnings).toBeUndefined();
			expect(readChain).toHaveBeenCalledTimes(reads);
		},
	);

	test.each([
		["with", ["--wait"]],
		["without", []],
	])(
		"remove %s --wait warns that any device is still allowed",
		async (_name, flags) => {
			chainStates = [ANY_ON];

			const { code, output } = await runJson([...REMOVE, ...flags]);

			expect(code).toBe(0);
			expect(output).toEqual({
				success: true,
				...deviceWrite,
				warnings: [ANY_DEVICE_WARNING],
			});
			expect(readChain).toHaveBeenCalledTimes(1);
		},
	);

	// The transaction is already confirmed, so a failed read is not a failure.
	test("remove without --wait still succeeds when allow-any-device cannot be read", async () => {
		chainStates = [new Error("fetch failed")];

		const { code, output } = await runJson(REMOVE);

		expect(code).toBe(0);
		expect(output).toEqual({
			success: true,
			...deviceWrite,
			warnings: [
				"Could not check whether allowAnyDevice is enabled: fetch failed",
			],
		});
	});

	test("text mode waits and reports on stderr", async () => {
		chainStates = [NOT_LISTED, LISTED];

		const result = await runCli([...ADD, "--wait"]);

		expect(result.code).toBe(0);
		expect(result.stdout).toBe("");
		expect(result.stderr).toContain(`Added ${DEVICE_ID}\n`);
		expect(result.stderr).toEndWith("On-chain allowlist updated.\n");
	});

	test("text mode warns about allow-any-device only with --wait", async () => {
		chainStates = [ANY_ON];

		const waited = await runCli([...REMOVE, "--wait"]);
		const notWaited = await runCli(REMOVE);

		expect(waited.stderr).toEndWith(`Warning: ${ANY_DEVICE_WARNING}\n`);
		expect(notWaited.stderr).not.toContain("allowAnyDevice");
		expect(notWaited.stderr).toContain("Use --wait to verify via RPC.");
		expect(readChain).toHaveBeenCalledTimes(1);
	});
});
