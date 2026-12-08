import { z } from "zod";
import type {
	CommandArgument,
	CommandGroup,
	CommandMeta,
} from "@/src/core/types";

export const appsLaunchTokenGroup: CommandGroup = {
	path: ["apps", "launch-token"],
	meta: {
		name: "launch-token",
		category: "manage",
		description: "Rotate or clear an app's launch token with staged changes",
		stability: "stable",
	},
};

const appIdArgument: CommandArgument = {
	name: "app_id",
	description: "App ID (hex)",
	required: true,
	target: "appId",
};

const APP_ID_EXAMPLE = "0123456789abcdef0123456789abcdef01234567";

export const appsLaunchTokenAppSchema = z.object({
	appId: z.string(),
});

export type AppsLaunchTokenAppInput = z.infer<typeof appsLaunchTokenAppSchema>;

export const appsLaunchTokenStatusCommandMeta: CommandMeta = {
	name: "status",
	description:
		"Show the app's active and pending token hashes and which one each CVM carries",
	stability: "stable",
	arguments: [appIdArgument],
	examples: [
		{
			name: "Show the launch token status",
			value: `phala apps launch-token status ${APP_ID_EXAMPLE}`,
		},
	],
};

export const appsLaunchTokenSetCommandMeta: CommandMeta = {
	name: "set",
	description:
		"Create a pending launch token, print it once, and stage its hash on every CVM. No CVM restarts.",
	stability: "stable",
	arguments: [appIdArgument],
	options: [
		{
			name: "token",
			description:
				"Token to use (at least 32 bytes). Omit to have Phala Cloud generate one.",
			type: "string",
			target: "token",
		},
		{
			name: "no-stage",
			description:
				"Only create the pending token; do not stage drafts on the CVMs",
			type: "boolean",
			target: "noStage",
		},
	],
	examples: [
		{
			name: "Generate a pending token and stage it on every CVM",
			value: `phala apps launch-token set ${APP_ID_EXAMPLE}`,
		},
		{
			name: "Only create the pending token",
			value: `phala apps launch-token set ${APP_ID_EXAMPLE} --no-stage`,
		},
	],
};

export const appsLaunchTokenSetCommandSchema = z.object({
	appId: z.string(),
	token: z.string().optional(),
	noStage: z.boolean().default(false),
});

export type AppsLaunchTokenSetCommandInput = z.infer<
	typeof appsLaunchTokenSetCommandSchema
>;

export const appsLaunchTokenStageCommandMeta: CommandMeta = {
	name: "stage",
	description:
		"Stage the pending token's hash (or the removal of the hash) as a draft on every CVM. No CVM restarts.",
	stability: "stable",
	arguments: [appIdArgument],
	options: [
		{
			name: "target",
			description:
				"Stage the pending token's hash (pending) or remove it (none)",
			type: "string",
			target: "target",
		},
		{
			name: "dry-run",
			description: "Preview every CVM without storing any draft",
			type: "boolean",
			target: "dryRun",
		},
	],
	examples: [
		{
			name: "Preview the pending token on every CVM",
			value: `phala apps launch-token stage ${APP_ID_EXAMPLE} --dry-run`,
		},
		{
			name: "Stage the removal of the hash",
			value: `phala apps launch-token stage ${APP_ID_EXAMPLE} --target none`,
		},
	],
};

export const appsLaunchTokenStageCommandSchema = z.object({
	appId: z.string(),
	target: z.enum(["pending", "none"]).default("pending"),
	dryRun: z.boolean().default(false),
});

export type AppsLaunchTokenStageCommandInput = z.infer<
	typeof appsLaunchTokenStageCommandSchema
>;

export const appsLaunchTokenPromoteCommandMeta: CommandMeta = {
	name: "promote",
	description:
		"Make the pending token the active one. Refused while a CVM still carries the old hash.",
	stability: "stable",
	arguments: [appIdArgument],
	examples: [
		{
			name: "Promote after every CVM applied its draft",
			value: `phala apps launch-token promote ${APP_ID_EXAMPLE}`,
		},
	],
};

export const appsLaunchTokenDiscardCommandMeta: CommandMeta = {
	name: "discard",
	description:
		"Discard the pending token and keep the active one. Refused while a CVM carries its hash.",
	stability: "stable",
	arguments: [appIdArgument],
	examples: [
		{
			name: "Discard the pending token",
			value: `phala apps launch-token discard ${APP_ID_EXAMPLE}`,
		},
	],
};

export const appsLaunchTokenClearCommandMeta: CommandMeta = {
	name: "clear",
	description:
		"Remove the app's launch tokens. While CVMs carry a hash or a draft sets one, stage its removal instead and exit 1 until the tokens are cleared.",
	stability: "stable",
	arguments: [appIdArgument],
	examples: [
		{
			name: "Stage the removal, apply each draft, then clear",
			value: `phala apps launch-token clear ${APP_ID_EXAMPLE}`,
		},
	],
};
