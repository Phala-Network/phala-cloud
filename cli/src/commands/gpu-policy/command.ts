import { z } from "zod";
import {
	cvmIdOption,
	interactiveOption,
	jsonOption,
	privateKeyOption,
	rpcUrlOption,
	transactionHashOption,
} from "@/src/core/common-flags";
import type {
	CommandGroup,
	CommandMeta,
	CommandOption,
} from "@/src/core/types";

export const gpuPolicyGroup: CommandGroup = {
	path: ["gpu-policy"],
	meta: {
		name: "gpu-policy",
		description: `Show or change the GPU policy of a GPU CVM

Supported configurations:

  Default          No policy. GPU attestation on, confidential computing on.
  Attestation off  {"attest_gpu": false}. Confidential computing on and GPU
                   memory protected, but no GPU evidence. Use it to recover
                   from GPU attestation failures.
  DevTools         {"allow_devtools": true, "attest_gpu": false}. Profiling and
                   debug tools on Blackwell GPUs. GPU memory is not
                   confidential and there is no GPU evidence.

Changing the policy changes the compose hash. A running CVM restarts; a stopped
CVM stays stopped.

Rescue a CVM whose GPUs fail to start:
  phala gpu-policy set attestation-off --cvm-id <id> --yes && phala cvms start <id>`,
		category: "manage",
		stability: "unstable",
	},
};

const targeting = [cvmIdOption, interactiveOption];

const readSchema = z.object({
	cvmId: z.string().optional(),
	interactive: z.boolean().default(false),
	json: z.boolean().default(false),
});

export const showMeta: CommandMeta = {
	name: "show",
	description:
		"Show the GPU policy, the configuration it maps to, GPU modes, and staged changes",
	stability: "unstable",
	options: [...targeting, jsonOption],
	examples: [
		{
			name: "Show the GPU policy",
			value: "phala gpu-policy show --cvm-id my-cvm",
		},
	],
};
export const showSchema = readSchema;

const writeOptions: readonly CommandOption[] = [
	...targeting,
	{ name: "yes", type: "boolean", description: "Confirm the policy update" },
	{
		name: "stage",
		type: "boolean",
		description:
			"Stage the change in the CVM draft instead of applying it. Apply it with phala cvms draft apply",
	},
	{
		name: "wait",
		type: "boolean",
		description: "Wait for the update to complete",
	},
	{
		name: "prepare-only",
		type: "boolean",
		description: "Prepare an on-chain update without signing it",
	},
	{
		name: "compose-hash",
		type: "string",
		description: "Compose hash from a prepared update",
	},
	transactionHashOption,
	privateKeyOption,
	rpcUrlOption,
];

const writeSchema = readSchema.extend({
	yes: z.boolean().default(false),
	stage: z.boolean().default(false),
	wait: z.boolean().default(false),
	prepareOnly: z.boolean().default(false),
	composeHash: z.string().min(1).optional(),
	transactionHash: z.string().min(1).optional(),
	privateKey: z.string().optional(),
	rpcUrl: z.string().optional(),
});

export type GpuPolicyWriteInput = z.output<typeof writeSchema>;

export const setMeta: CommandMeta = {
	name: "set",
	description:
		"Replace the GPU policy with a preset (attestation-off, devtools) or a JSON object",
	stability: "unstable",
	arguments: [
		{
			name: "preset",
			description: "attestation-off or devtools",
			required: false,
			target: "preset",
		},
	],
	options: [
		...writeOptions,
		{
			name: "file",
			type: "string",
			argumentName: "path|-",
			description:
				"Send the exact JSON policy object from a file, or from stdin with -",
		},
		{
			name: "stdin",
			type: "boolean",
			description: "Read the JSON policy object from stdin. Needs --yes",
		},
	],
	examples: [
		{
			name: "Turn GPU attestation off",
			value: "phala gpu-policy set attestation-off --cvm-id my-cvm",
		},
		{
			name: "Allow profiling and debug tools (Blackwell)",
			value: "phala gpu-policy set devtools --cvm-id my-cvm",
		},
		{
			name: "Send an exact policy object",
			value: "phala gpu-policy set --file gpu-policy.json --cvm-id my-cvm",
		},
		{
			name: "Rescue a CVM whose GPUs fail to start",
			value:
				"phala gpu-policy set attestation-off --cvm-id <id> --yes && phala cvms start <id>",
		},
	],
};
export const setSchema = writeSchema.extend({
	preset: z.string().min(1).optional(),
	file: z.string().min(1).optional(),
	stdin: z.boolean().default(false),
});
export type GpuPolicySetInput = z.output<typeof setSchema>;

export const resetMeta: CommandMeta = {
	name: "reset",
	description: "Remove the GPU policy and return to the default policy",
	stability: "unstable",
	options: writeOptions,
	examples: [
		{
			name: "Return to the default policy",
			value: "phala gpu-policy reset --cvm-id my-cvm",
		},
	],
};
export const resetSchema = writeSchema;
