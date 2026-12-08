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
		description: "Issue an app's launch token and stage it on or off its CVMs",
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
		"Show whether the app's launch token is off, on or changing, and what each CVM carries",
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
		"Create a launch token, print it once, and stage its hash on every CVM. No CVM restarts.",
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
			description: "Only create the token; do not stage drafts on the CVMs",
			type: "boolean",
			target: "noStage",
		},
	],
	examples: [
		{
			name: "Generate a token and stage it on every CVM",
			value: `phala apps launch-token set ${APP_ID_EXAMPLE}`,
		},
		{
			name: "Only create the token",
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
		"Stage the newest token's hash (or the removal of the hash) as a draft on every CVM. No CVM restarts.",
	stability: "stable",
	arguments: [appIdArgument],
	options: [
		{
			name: "target",
			description:
				"Stage the newest token's hash (newest, the default) or its removal (none)",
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
			name: "Preview the newest token on every CVM",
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
	target: z.enum(["newest", "none"]).default("newest"),
	dryRun: z.boolean().default(false),
});

export type AppsLaunchTokenStageCommandInput = z.infer<
	typeof appsLaunchTokenStageCommandSchema
>;

export const appsLaunchTokenCancelCommandMeta: CommandMeta = {
	name: "cancel",
	description:
		"Remove the staged launch token changes from every CVM's draft. Other staged changes and all tokens stay.",
	stability: "stable",
	arguments: [appIdArgument],
	examples: [
		{
			name: "Cancel the staged launch token change",
			value: `phala apps launch-token cancel ${APP_ID_EXAMPLE}`,
		},
	],
};
