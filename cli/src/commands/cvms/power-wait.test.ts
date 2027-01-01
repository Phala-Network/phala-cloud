import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { CommandContext } from "@/src/core/types";

const realCloud = await import(
	`${require.resolve("@phala/cloud")}?power-wait-test-real`
);
const realClient = await import(
	`${require.resolve("@/src/lib/client")}?power-wait-test-real`
);
const realCvms = await import(
	`${require.resolve("@/src/utils/cvms")}?power-wait-test-real`
);

const vm = {
	id: 1,
	name: "my-app",
	app_id: "abc",
	status: "stopping",
	vm_uuid: "vm-uuid",
	correlation_id: "correlation-id",
};
const safeStopCvm = mock(() => Promise.resolve({ success: true, data: vm }));
const safeStartCvm = mock(() => Promise.resolve({ success: true, data: vm }));
const safeRestartCvm = mock(() => Promise.resolve({ success: true, data: vm }));
const waitForCvmReady = mock((..._args: unknown[]) => Promise.resolve());
const getClient = mock(() => Promise.resolve({}));
const safeGetCvmInfo = mock((..._args: unknown[]) =>
	Promise.resolve<{
		success: boolean;
		data?: {
			status: string;
			id?: string;
			vm_uuid?: string | null;
			progress?: { target: string };
		};
	}>({
		success: true,
		data: { status: "confirmed" },
	}),
);
const waitForCvmPowerChange = mock((..._args: unknown[]) => Promise.resolve());

mock.module("@phala/cloud", () => ({
	...realCloud,
	safeStopCvm,
	safeStartCvm,
	safeRestartCvm,
	safeGetCvmInfo,
}));
mock.module("@/src/lib/client", () => ({ ...realClient, getClient }));
mock.module("@/src/utils/cvms", () => ({
	...realCvms,
	waitForCvmPowerChange,
	waitForCvmReady,
}));

const { cvmsStopCommand } = await import("./stop/index");
const { cvmsStartCommand } = await import("./start/index");
const { cvmsRestartCommand } = await import("./restart/index");

function makeContext(
	success: (data: unknown) => void = () => {},
): CommandContext {
	return {
		argv: [],
		rawFlags: {},
		rawPositionals: [],
		cwd: process.cwd(),
		env: process.env,
		stdout: process.stdout,
		stderr: process.stderr,
		stdin: process.stdin,
		projectConfig: {},
		globalOptions: { json: true },
		success,
		fail() {},
		failWithError() {},
		cvmId: "app_abc",
	} as unknown as CommandContext;
}

afterAll(() => {
	mock.module("@phala/cloud", () => ({ ...realCloud }));
	mock.module("@/src/lib/client", () => ({ ...realClient }));
	mock.module("@/src/utils/cvms", () => ({ ...realCvms }));
});

beforeEach(() => {
	waitForCvmPowerChange.mockClear();
	waitForCvmReady.mockClear();
	safeGetCvmInfo.mockClear();
});

test.each([
	{ uuid: null, expected: "cvm_42" },
	{ uuid: "vm-uuid", expected: "vm-uuid" },
])(
	"restart waits on $expected during another operation",
	async ({ uuid, expected }) => {
		safeGetCvmInfo.mockResolvedValueOnce({
			success: true,
			data: {
				id: "cvm_42",
				vm_uuid: uuid,
				status: "starting",
				progress: { target: "running" },
			},
		});
		const context = makeContext();
		const code = await cvmsRestartCommand.run({ interactive: false }, context);
		expect(code).toBe(0);
		expect(waitForCvmReady).toHaveBeenCalledTimes(1);
		expect(waitForCvmReady.mock.calls[0]?.[0]).toBe(expected);
	},
);

describe.each([
	["stop", cvmsStopCommand, "Stop"],
	["start", cvmsStartCommand, "Start"],
] as const)("cvms %s --wait", (_name, command, target) => {
	test("waits for the operation and the target state", async () => {
		const code = await command.run(
			{ cvmId: "app_abc", interactive: false, wait: true },
			makeContext(),
		);

		expect(code).toBe(0);
		expect(waitForCvmPowerChange).toHaveBeenCalledTimes(1);
		expect(waitForCvmPowerChange.mock.calls[0]?.[1]).toBe("vm-uuid");
		expect(waitForCvmPowerChange.mock.calls[0]?.[2]).toBe("correlation-id");
		expect(waitForCvmPowerChange.mock.calls[0]?.[4]).toBe(target);
	});

	test("reports the confirmed state after the wait", async () => {
		const reported: unknown[] = [];
		await command.run(
			{ cvmId: "app_abc", interactive: false, wait: true },
			makeContext((data) => reported.push(data)),
		);

		expect(safeGetCvmInfo.mock.calls[0]?.[1]).toEqual({ id: "vm-uuid" });
		expect(reported[0]).toMatchObject({
			cvm: { status: "confirmed" },
			message: expect.stringMatching(/stopped|running/),
		});
	});

	test("keeps the response state when the confirming read fails", async () => {
		safeGetCvmInfo.mockResolvedValueOnce({ success: false });
		const reported: unknown[] = [];
		await command.run(
			{ cvmId: "app_abc", interactive: false, wait: true },
			makeContext((data) => reported.push(data)),
		);

		expect(reported[0]).toMatchObject({ cvm: { status: "stopping" } });
	});

	test("does not wait without --wait", async () => {
		const code = await command.run(
			{ cvmId: "app_abc", interactive: false, wait: false },
			makeContext(),
		);

		expect(code).toBe(0);
		expect(waitForCvmPowerChange).not.toHaveBeenCalled();
	});
});
