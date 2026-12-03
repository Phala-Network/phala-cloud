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
const getClient = mock(() => Promise.resolve({}));
const waitForCvmPowerChange = mock((..._args: unknown[]) => Promise.resolve());

mock.module("@phala/cloud", () => ({
	...realCloud,
	safeStopCvm,
	safeStartCvm,
}));
mock.module("@/src/lib/client", () => ({ ...realClient, getClient }));
mock.module("@/src/utils/cvms", () => ({ ...realCvms, waitForCvmPowerChange }));

const { cvmsStopCommand } = await import("./stop/index");
const { cvmsStartCommand } = await import("./start/index");

function makeContext(): CommandContext {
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
		success() {},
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
});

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

	test("does not wait without --wait", async () => {
		const code = await command.run(
			{ cvmId: "app_abc", interactive: false, wait: false },
			makeContext(),
		);

		expect(code).toBe(0);
		expect(waitForCvmPowerChange).not.toHaveBeenCalled();
	});
});
