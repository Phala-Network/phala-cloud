#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchCommand } from "./core/dispatcher";
import {
	migrateStorage,
	shouldSkipStorageMigration,
} from "./core/migrate-storage";
import { CommandRegistry } from "./core/registry";
import { apiCommand } from "./commands/api";
import { authCommands } from "./commands/auth";
import { configCommands } from "./commands/config";
import { cvmsCommands } from "./commands/cvms";
import { deployCommand } from "./commands/deploy";
import { docsCommands } from "./commands/docs";
import { envsCommands } from "./commands/envs";
import { helpCommand } from "./commands/help";
import { linkCommand } from "./commands/link";
import { loginCommand } from "./commands/login";
import { logoutCommand } from "./commands/logout";
import { kmsCommands } from "./commands/kms";
import { nodesCommands } from "./commands/nodes";
import { osImagesCommand } from "./commands/os-images";
import { portPolicyCommands } from "./commands/port-policy";
import { simulatorCommands } from "./commands/simulator";
import { statusCommand } from "./commands/status";
import {
	profilesCommand,
	profilesUseCommand,
	profilesRenameCommand,
	profilesDeleteCommand,
	profilesRefreshCommand,
} from "./commands/profiles";
import { switchCommand } from "./commands/switch";
import { completionCommand } from "./commands/completion";
import { sshCommand } from "./commands/ssh";
import { cpCommand } from "./commands/cp";
import { psCommand } from "./commands/ps";
import { logsCommand } from "./commands/logs";
import { selfCommands } from "./commands/self";
import { appsCommand } from "./commands/apps";
import { appsComposeHashesCommands } from "./commands/apps/compose-hashes";
import { appsLaunchTokenCommands } from "./commands/apps/launch-token";
import { instancesGroup } from "./commands/instances/command";
import { instancesLsCommand } from "./commands/instances/ls";
import { instancesAddCommand } from "./commands/instances/add";
import { instancesRmCommand } from "./commands/instances/rm";
import { domainsGroup } from "./commands/domains/command";
import { domainsLsCommand } from "./commands/domains/ls";
import { domainsInspectCommand } from "./commands/domains/inspect";
import { domainsCheckCommand } from "./commands/domains/check";
import { domainsAddCommand } from "./commands/domains/add";
import { domainsVerifyCommand } from "./commands/domains/verify";
import { domainsRmCommand } from "./commands/domains/rm";
import { domainsSetupCommand } from "./commands/domains/setup";
import { instanceTypesCommand } from "./commands/instance-types";
import { cvmsRuntimeConfigCommand } from "./commands/cvms/runtime-config";
import { sshKeysCommands } from "./commands/ssh-keys";
import { billingGroup, billingBalanceCommand } from "./commands/billing";
import { whoamiCommand } from "./commands/whoami";
import { allowDevicesCommands } from "./commands/allow-devices";
import { keccak256sumCommand } from "./commands/keccak256sum";
import { annotationsCommand } from "./commands/annotations";
import { gpuPolicyCommands } from "./commands/gpu-policy";
import { detectRuntimeFromProcess } from "./core/package-manager";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const packageJsonPath = join(__dirname, "../package.json");
const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8"));

// __GIT_INFO__ is replaced at compile time by tsup/esbuild
declare const __GIT_INFO__: string;
const gitInfo = typeof __GIT_INFO__ !== "undefined" ? __GIT_INFO__ : "";
const version = `v${packageJson.version}${gitInfo}`;
const runtime = detectRuntimeFromProcess();

const registry = new CommandRegistry();

// Top-level commands
registry.registerCommand(deployCommand);
registry.registerGroup(portPolicyCommands.group);
for (const command of portPolicyCommands.commands)
	registry.registerCommand(command);
registry.registerCommand(appsCommand);
registry.registerGroup(instancesGroup);
registry.registerCommand(instancesLsCommand);
registry.registerCommand(instancesAddCommand);
registry.registerCommand(instancesRmCommand);
registry.registerGroup(domainsGroup);
registry.registerCommand(domainsLsCommand);
registry.registerCommand(domainsInspectCommand);
registry.registerCommand(domainsCheckCommand);
registry.registerCommand(domainsAddCommand);
registry.registerCommand(domainsVerifyCommand);
registry.registerCommand(domainsRmCommand);
registry.registerCommand(domainsSetupCommand);
registry.registerCommand(instanceTypesCommand);
registry.registerCommand(linkCommand);
registry.registerCommand(sshCommand);
registry.registerCommand(cpCommand);
registry.registerCommand(psCommand);
registry.registerCommand(logsCommand);
registry.registerCommand(cvmsRuntimeConfigCommand);
registry.registerCommand(loginCommand);
registry.registerCommand(logoutCommand);
registry.registerCommand(profilesCommand);
registry.registerCommand(profilesUseCommand);
registry.registerCommand(profilesRenameCommand);
registry.registerCommand(profilesDeleteCommand);
registry.registerCommand(profilesRefreshCommand);
registry.registerCommand(switchCommand);
registry.registerCommand(apiCommand);
registry.registerCommand(statusCommand);
registry.registerCommand(whoamiCommand);
registry.registerCommand(completionCommand);
registry.registerCommand(osImagesCommand);
registry.registerCommand(keccak256sumCommand);
registry.registerCommand(annotationsCommand);
registry.registerCommand(helpCommand);

// Command groups + subcommands
registry.registerGroup(billingGroup);
registry.registerCommand(billingBalanceCommand);

registry.registerGroup(selfCommands.group);
for (const command of selfCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(authCommands.group);
for (const command of authCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(configCommands.group);
for (const command of configCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(docsCommands.group);
for (const command of docsCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(cvmsCommands.group);
for (const command of cvmsCommands.commands) {
	registry.registerCommand(command);
}
for (const subgroup of cvmsCommands.subgroups ?? []) {
	registry.registerGroup(subgroup.group);
	for (const command of subgroup.commands) {
		registry.registerCommand(command);
	}
}

registry.registerGroup(gpuPolicyCommands.group);
for (const command of gpuPolicyCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(appsLaunchTokenCommands.group);
for (const command of appsLaunchTokenCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(appsComposeHashesCommands.group);
for (const command of appsComposeHashesCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(envsCommands.group);
for (const command of envsCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(sshKeysCommands.group);
for (const command of sshKeysCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(kmsCommands.group);
for (const command of kmsCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(nodesCommands.group);
for (const command of nodesCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(simulatorCommands.group);
for (const command of simulatorCommands.commands) {
	registry.registerCommand(command);
}

registry.registerGroup(allowDevicesCommands.group);
for (const command of allowDevicesCommands.commands) {
	registry.registerCommand(command);
}

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

// A reader that closes the pipe early, as in `phala ... | head`, is not a
// failure of the command. Without a listener the EPIPE would crash the process.
for (const stream of [process.stdout, process.stderr]) {
	stream.on("error", (error: NodeJS.ErrnoException) => {
		if (error.code !== "EPIPE") throw error;
	});
}

// Piped stdout is async in Node.js. Calling process.exit() before the stream
// drains discards everything still in the user-space buffer — with the default
// 64KB kernel pipe buffer, output to a pipe truncates at exactly 65536 bytes
// while output to a file (synchronous) is complete. Wait for the buffer to
// flush first; the timeout only caps a wedged reader, it never speeds up exit.
// The callback of an empty write runs once everything queued before it is out;
// "drain" would not do, as it only follows a write() that returned false.
async function flushStream(stream: NodeJS.WriteStream): Promise<void> {
	if (stream.destroyed || stream.writableLength === 0) {
		return;
	}
	await Promise.race([
		new Promise((resolve) => stream.write("", resolve)),
		new Promise((resolve) => setTimeout(resolve, 5000)),
	]);
}

async function main(): Promise<void> {
	const argv = process.argv.slice(2);
	if (!shouldSkipStorageMigration(argv)) {
		await migrateStorage({ env: process.env, stderr: process.stderr });
	}

	const exitCode = await dispatchCommand({
		registry,
		argv,
		executableName: packageJson.name ?? "phala",
		version,
		packageName: packageJson.name ?? "phala",
		packageVersion: packageJson.version,
		runtime,
		cwd: process.cwd(),
		env: process.env,
		stdout: process.stdout,
		stderr: process.stderr,
		stdin: process.stdin,
	});

	await Promise.all([flushStream(process.stdout), flushStream(process.stderr)]);
	process.exit(exitCode);
}

main().catch(async (error) => {
	console.error("An error occurred:", error);
	await Promise.all([flushStream(process.stdout), flushStream(process.stderr)]);
	process.exit(1);
});
