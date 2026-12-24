import { selectCvm } from "@/src/api/cvms";
import {
	type CliErrorAuthScope,
	buildJsonCliError,
	normalizeCliError,
	renderHumanCliError,
} from "@/src/utils/logger";
import { resolveAuthForContext } from "@/src/lib/client";
import { getProjectConfig } from "@/src/utils/project-config";
import {
	type CvmIdInput,
	ApiVersionDateSchema,
	SUPPORTED_API_VERSIONS,
} from "@phala/cloud";
import chalk from "chalk";
import { ZodError } from "zod";
import { isKnownApiVersion, setApiVersionOverride } from "./api-version";
import { formatCommandHelp, formatGlobalHelp, formatGroupHelp } from "./help";
import { buildCommandSchemaInput } from "./input-builder";
import { setJsonMode } from "./json-mode";
import { hoistLeadingGlobalOptions, parseCommandArguments } from "./parser";
import type { CommandRegistry } from "./registry";
import type { CommandContext, CommandDefinition } from "./types";
import { checkForUpdates, getCachedUpdateNotice } from "./update-check";

export interface DispatchOptions {
	readonly registry: CommandRegistry;
	readonly argv: readonly string[];
	readonly executableName: string;
	readonly version: string;
	readonly packageName: string;
	readonly packageVersion: string;
	readonly runtime: "node" | "bun";
	readonly cwd: string;
	readonly env: NodeJS.ProcessEnv;
	readonly stdout: NodeJS.WriteStream;
	readonly stderr: NodeJS.WriteStream;
	readonly stdin: NodeJS.ReadStream;
}

export async function dispatchCommand(
	options: DispatchOptions,
): Promise<number> {
	const {
		registry,
		executableName,
		version,
		packageName,
		packageVersion,
		runtime,
		stdout,
		stderr,
		stdin,
		env,
		cwd,
	} = options;
	const argv = hoistLeadingGlobalOptions(options.argv);

	const commandSegments = collectCommandSegments(argv);

	// Check if it's a group without subcommand first
	const groupNode =
		commandSegments.length > 0 ? registry.getNode(commandSegments) : null;

	if (groupNode?.group) {
		// Check if user wants help or provided no additional args after group name
		const remainingArgv = argv.slice(commandSegments.length);
		const parsed = parseCommandArguments(remainingArgv, undefined);

		if (parsed.flags["--help"] || parsed.positionals.length === 0) {
			return handleGroupRequest({
				registry,
				argv,
				executableName,
				version,
				packageName,
				packageVersion,
				runtime,
				env,
				stdout,
				stderr,
				groupPath: commandSegments,
			});
		}
	}

	const resolved = registry.resolveCommand(commandSegments);

	if (!resolved) {
		// Check if the first segment is a group but subsequent segments don't match
		if (commandSegments.length > 1) {
			const firstSegmentNode = registry.getNode([commandSegments[0]]);
			if (firstSegmentNode?.group) {
				// This is a group with unknown subcommand
				return handleGroupRequest({
					registry,
					argv,
					executableName,
					version,
					packageName,
					packageVersion,
					runtime,
					env,
					stdout,
					stderr,
					groupPath: [commandSegments[0]],
				});
			}
		}

		return handleGlobalRequest({
			registry,
			argv,
			executableName,
			version,
			packageName,
			packageVersion,
			runtime,
			env,
			stdout,
			stderr,
		});
	}

	const { definition, consumed, remaining } = resolved;

	if (
		remaining.length > 0 &&
		(!definition.meta.arguments || definition.meta.arguments.length === 0)
	) {
		const consumedPath = consumed.join(" ");
		const unknown = remaining.join(" ");
		const maybeCvmId = remaining[0];
		if (
			(consumedPath === "ssh-keys list" || consumedPath === "ssh-keys ls") &&
			maybeCvmId &&
			!maybeCvmId.startsWith("-")
		) {
			stderr.write(
				`phala ssh-keys list shows your account keys, not a CVM. To see which keys ${maybeCvmId} authorizes, run: ${executableName} ssh-keys show ${maybeCvmId}\n`,
			);
			return 1;
		}
		stderr.write(
			`Unknown subcommand "${unknown}" for "${consumedPath}". Run \`${executableName} ${consumedPath} --help\` for usage.\n`,
		);
		return 1;
	}

	const commandArgv = argv.slice(consumed.length);
	// Best guess until the arguments parse, so that an argument error raised by
	// the parser itself is still reported in the requested format.
	let jsonMode = commandArgv.includes("--json");

	try {
		const parsedArguments = parseCommandArguments(
			commandArgv,
			definition.meta.options,
		);

		// Capture the JSON flag for this dispatch. The module-level json-mode
		// global is still updated for isInteractive() consumers, but every
		// output render below must read this local: in-process runners can
		// interleave another dispatch that flips the global while this
		// command is still awaiting, which would misroute this command's
		// JSON output to the human renderer.
		jsonMode = parsedArguments.flags["--json"] === true;
		setJsonMode(jsonMode);

		const rawApiVersion = parsedArguments.flags["--api-version"];
		if (typeof rawApiVersion === "string") {
			if (isKnownApiVersion(rawApiVersion)) {
				setApiVersionOverride(rawApiVersion);
			} else if (
				definition.meta.allowUnlistedApiVersion &&
				ApiVersionDateSchema.safeParse(rawApiVersion).success
			) {
				// Only the action gets this date. The SDK client stays on its default pin.
				setApiVersionOverride(undefined);
			} else {
				const hint = definition.meta.allowUnlistedApiVersion
					? "Use a valid date in YYYY-MM-DD format."
					: `Supported versions: ${SUPPORTED_API_VERSIONS.join(", ")}`;
				stderr.write(`Invalid API version "${rawApiVersion}". ${hint}\n`);
				return 1;
			}
		}

		if (parsedArguments.flags["--version"]) {
			stdout.write(`${version}\n`);
			return 0;
		}

		if (parsedArguments.flags["--help"]) {
			stdout.write(
				`${formatCommandHelp({ executableName, definition, registry })}\n`,
			);
			return 0;
		}

		let projectConfig: ReturnType<typeof getProjectConfig>;
		try {
			projectConfig = getProjectConfig(cwd);
		} catch (error) {
			const envelope = normalizeCliError(error);
			if (jsonMode) {
				stdout.write(
					`${JSON.stringify(buildJsonCliError(envelope), null, 2)}\n`,
				);
			} else {
				stderr.write(renderHumanCliError(envelope));
			}
			return 1;
		}
		const schemaInput = buildCommandSchemaInput(
			definition.meta,
			parsedArguments,
		);

		// An offline option means the command must not touch the network at all:
		// skip the npm update check (it would fetch registry.npmjs.org).
		const isOffline =
			definition.meta.offlineWhenOption !== undefined &&
			schemaInput.options[definition.meta.offlineWhenOption] !== undefined;
		const shouldRunUpdateCheck = !(
			(definition.path[0] === "self" && definition.path[1] === "update") ||
			isOffline
		);
		const updateNoticePromise = shouldRunUpdateCheck
			? checkForUpdates({
					executableName,
					packageName,
					currentVersion: packageVersion,
					runtime,
					env,
					isJson: parsedArguments.flags["--json"] === true,
					stderrIsTTY: stderr.isTTY === true,
				})
			: Promise.resolve(null);

		if (definition.meta.stability === "deprecated") {
			stderr.write(
				chalk.yellow(
					"Warning: This command is deprecated and may be removed in a future version.\n",
				),
			);
		}

		const rawTimeout = schemaInput.options.timeout;
		let timeoutSeconds: number | undefined;
		if (typeof rawTimeout === "number") {
			if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) {
				stderr.write(
					`Invalid --timeout value "${rawTimeout}". Must be a positive number of seconds.\n`,
				);
				return 1;
			}
			timeoutSeconds = rawTimeout;
		}

		const globalOptions = {
			apiToken:
				typeof schemaInput.options.apiToken === "string"
					? schemaInput.options.apiToken
					: undefined,
			json: schemaInput.options.json === true,
			interactive:
				schemaInput.options.json === true
					? false
					: schemaInput.options.interactive === true,
			profile:
				typeof schemaInput.options.profile === "string"
					? schemaInput.options.profile
					: undefined,
			apiVersion: typeof rawApiVersion === "string" ? rawApiVersion : undefined,
			timeout: timeoutSeconds,
		} as const;

		const mergedInput = {
			...schemaInput.options,
			...schemaInput.positionals,
			options: schemaInput.options,
			positionals: schemaInput.positionals,
			raw: schemaInput.raw,
		};

		// Parse CVM ID with priority: interactive > --cvm-id > phala.toml
		let cvmId: CvmIdInput | undefined;

		// Always check for cvmId, even if not explicitly in mergedInput
		const rawCvmId = "cvmId" in mergedInput ? mergedInput.cvmId : undefined;
		const isInteractive = globalOptions.interactive;

		// DEBUG
		if (parsedArguments.flags["--debug"]) {
			console.log(
				"[DISPATCHER DEBUG] 'cvmId' in mergedInput:",
				"cvmId" in mergedInput,
			);
			console.log("[DISPATCHER DEBUG] rawCvmId:", rawCvmId);
			console.log(
				"[DISPATCHER DEBUG] mergedInput keys:",
				Object.keys(mergedInput),
			);
		}

		// Priority 1: Interactive mode (if enabled AND command accepts cvmId)
		const commandAcceptsCvmId = [
			...(definition.meta.arguments ?? []),
			...(definition.meta.options ?? []),
		].some(
			(arg) =>
				arg.target === "cvmId" ||
				arg.name === "cvm-id" ||
				arg.name === "cvm_id",
		);

		const selection = definition.meta.interactiveCvmSelection;
		const requireVmUuid = selection?.identifier === "uuid";
		const skipSelection =
			(selection?.skipWhenOption &&
				schemaInput.options[selection.skipWhenOption]) ||
			isOffline;
		if (isInteractive && commandAcceptsCvmId && !skipSelection) {
			if (requireVmUuid && (!stdin.isTTY || !stderr.isTTY)) {
				stderr.write(
					"Interactive CVM selection needs a terminal. Pass --cvm-id instead.\n",
				);
				return 1;
			}
			const selected = await selectCvm(
				{ env, projectConfig, globalOptions },
				{ requireVmUuid },
			);
			if (selected) {
				cvmId = requireVmUuid ? { uuid: selected } : { app_id: selected };
			} else if (requireVmUuid) {
				stderr.write("No CVM selected. Pass --cvm-id to select one.\n");
				return 1;
			}
		}

		// Priority 2: User-specified --cvm-id (if not in interactive or no selection)
		if (!cvmId && rawCvmId && typeof rawCvmId === "string") {
			cvmId = { id: rawCvmId };
		}

		// Priority 3: phala.toml configuration (if nothing specified above)
		if (!cvmId) {
			const projectCvmId = projectConfig.cvm_id;
			if (projectCvmId) {
				cvmId = { id: projectCvmId };
			}
		}

		// DEBUG
		if (parsedArguments.flags["--debug"]) {
			console.log("[DISPATCHER DEBUG] final cvmId:", JSON.stringify(cvmId));
			console.log("[DISPATCHER DEBUG] cvmId type:", typeof cvmId);
			console.log(
				"[DISPATCHER DEBUG] cvmId is undefined:",
				cvmId === undefined,
			);
		}

		const context: CommandContext = {
			argv: commandArgv,
			rawFlags: parsedArguments.flags,
			rawPositionals: parsedArguments.positionals,
			cwd,
			env,
			stdout,
			stderr,
			stdin,
			projectConfig,
			globalOptions,
			cvmId,
			cli: {
				executableName,
				packageName,
				packageVersion,
				runtime,
			},

			success(data: unknown): void {
				if (jsonMode) {
					const output =
						typeof data === "string"
							? { success: true, message: data }
							: {
									success: true,
									...(typeof data === "object" && data !== null
										? data
										: { data }),
								};
					stdout.write(`${JSON.stringify(output, null, 2)}\n`);
				} else {
					// Human-readable to stdout
					if (typeof data === "string") {
						stdout.write(`${chalk.green("✓")} ${chalk.green(data)}\n`);
					} else {
						stdout.write(`${chalk.green("✓")} Success\n`);
						stdout.write(`${JSON.stringify(data, null, 2)}\n`);
					}
				}
			},

			fail(message: string, details?: unknown): void {
				if (jsonMode) {
					stdout.write(
						`${JSON.stringify(
							{
								success: false,
								error: message,
								...(details && { details }),
							},
							null,
							2,
						)}\n`,
					);
				} else {
					// Human-readable to stderr
					stderr.write(`${chalk.red("✗")} ${chalk.red(message)}\n`);
					if (details) {
						stderr.write(`${JSON.stringify(details, null, 2)}\n`);
					}
				}
			},

			failWithError(
				error: unknown,
				options?: {
					readonly operation?: string;
					readonly debug?: boolean;
					readonly guidance?: string;
				},
			): void {
				const envelope = normalizeCliError(error);
				if (jsonMode) {
					const payload = buildJsonCliError(envelope, {
						operation: options?.operation,
						debug: options?.debug,
					});
					stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
					return;
				}
				stderr.write(
					renderHumanCliError(envelope, {
						operation: options?.operation,
						debug: options?.debug,
						guidance: options?.guidance,
						authScope: describeAuthScope({
							env,
							projectConfig,
							globalOptions,
						}),
					}),
				);
			},
		};

		// DEBUG: Check context.cvmId right after creation
		if (parsedArguments.flags["--debug"]) {
			console.log(
				"[DISPATCHER DEBUG] context.cvmId after creation:",
				JSON.stringify(context.cvmId),
			);
		}

		const parsedInput = definition.schema.parse(mergedInput, {
			// Needed to tell a missing argument (input is undefined) from an invalid one.
			reportInput: true,
		}) as Record<string, unknown>;
		const handlerInput = Object.freeze({
			...parsedInput,
			json: globalOptions.json,
			interactive: globalOptions.interactive,
			...(globalOptions.apiToken !== undefined
				? { apiToken: globalOptions.apiToken }
				: {}),
			...(globalOptions.profile !== undefined
				? { profile: globalOptions.profile }
				: {}),
		});

		// DEBUG: Check context.cvmId before calling handler
		if (parsedArguments.flags["--debug"]) {
			console.log(
				"[DISPATCHER DEBUG] context.cvmId before handler:",
				JSON.stringify(context.cvmId),
			);
		}

		const result = await definition.run(handlerInput, context);
		const updateNotice = await updateNoticePromise;
		if (typeof result === "number") {
			if (result === 0 && updateNotice && !jsonMode) {
				stderr.write(updateNotice.message);
			}
			return result;
		}
		if (updateNotice && !jsonMode) {
			stderr.write(updateNotice.message);
		}
		return 0;
	} catch (error) {
		if (error instanceof ZodError) {
			// Check if the error is due to missing required positional argument
			const hasMissingRequired = error.issues.some(
				(issue) =>
					issue.code === "invalid_type" &&
					"input" in issue &&
					issue.input === undefined,
			);

			// If missing required argument and no positionals were provided, show help
			// Check commandArgv for non-flag arguments (positionals)
			const hasPositionals = commandArgv.some((arg) => !arg.startsWith("-"));
			if (hasMissingRequired && !hasPositionals) {
				stdout.write(
					`${formatCommandHelp({ executableName, definition, registry })}\n`,
				);
				return 0;
			}

			writeInputError(formatValidationError(error));
			return 1;
		}
		if (isArgError(error)) {
			writeInputError(error.message);
			return 1;
		}
		throw error;
	}

	function writeInputError(message: string): void {
		const text = message.trimEnd();
		if (jsonMode) {
			stdout.write(
				`${JSON.stringify({ success: false, error: text }, null, 2)}\n`,
			);
		} else {
			stderr.write(`${text}\n`);
		}
	}
}

interface GlobalRequestOptions {
	readonly registry: CommandRegistry;
	readonly argv: readonly string[];
	readonly executableName: string;
	readonly version: string;
	readonly packageName: string;
	readonly packageVersion: string;
	readonly runtime: "node" | "bun";
	readonly env: NodeJS.ProcessEnv;
	readonly stdout: NodeJS.WriteStream;
	readonly stderr: NodeJS.WriteStream;
}

function handleGlobalRequest(options: GlobalRequestOptions): number {
	const {
		registry,
		argv,
		executableName,
		version,
		packageName,
		packageVersion,
		runtime,
		env,
		stdout,
		stderr,
	} = options;

	try {
		const parsed = parseCommandArguments(argv, undefined);

		if (parsed.flags["--version"]) {
			stdout.write(`${version}\n`);
			return 0;
		}

		if (parsed.flags["--help"]) {
			stdout.write(`${formatGlobalHelp({ registry, executableName })}\n`);
			return 0;
		}

		if (parsed.positionals.length === 0) {
			// Show help directly instead of error message
			stdout.write(`${formatGlobalHelp({ registry, executableName })}\n`);
			const cachedNotice = getCachedUpdateNotice({
				executableName,
				packageName,
				currentVersion: packageVersion,
				runtime,
				env,
				isJson: false,
				stderrIsTTY: stderr.isTTY === true,
			});
			if (cachedNotice) {
				stderr.write(cachedNotice.message);
			}
			return 0;
		}

		const unknown = parsed.positionals.join(" ");
		stderr.write(
			`Unknown command \"${unknown}\". Run \`${executableName} --help\` for a list of commands.\n`,
		);
		return 1;
	} catch (error) {
		if (isArgError(error)) {
			stderr.write(`${error.message}\n`);
			return 1;
		}
		throw error;
	}
}

interface GroupRequestOptions {
	readonly registry: CommandRegistry;
	readonly argv: readonly string[];
	readonly executableName: string;
	readonly version: string;
	readonly packageName: string;
	readonly packageVersion: string;
	readonly runtime: "node" | "bun";
	readonly env: NodeJS.ProcessEnv;
	readonly stdout: NodeJS.WriteStream;
	readonly stderr: NodeJS.WriteStream;
	readonly groupPath: readonly string[];
}

function handleGroupRequest(options: GroupRequestOptions): number {
	const {
		registry,
		argv,
		executableName,
		version,
		packageName,
		packageVersion,
		runtime,
		env,
		stdout,
		stderr,
		groupPath,
	} = options;

	try {
		const commandArgv = argv.slice(groupPath.length);
		const parsed = parseCommandArguments(commandArgv, undefined);

		if (parsed.flags["--version"]) {
			stdout.write(`${version}\n`);
			return 0;
		}

		if (parsed.flags["--help"] || parsed.positionals.length === 0) {
			// Show group help
			stdout.write(
				`${formatGroupHelp({ registry, executableName, groupPath })}\n`,
			);
			if (!parsed.flags["--help"]) {
				const cachedNotice = getCachedUpdateNotice({
					executableName,
					packageName,
					currentVersion: packageVersion,
					runtime,
					env,
					isJson: false,
					stderrIsTTY: stderr.isTTY === true,
				});
				if (cachedNotice) {
					stderr.write(cachedNotice.message);
				}
			}
			return 0;
		}

		// If there are positionals, it means unknown subcommand
		const unknown = parsed.positionals.join(" ");
		const groupName = groupPath.join(" ");
		stderr.write(
			`Unknown subcommand \"${unknown}\" for \"${groupName}\". Run \`${executableName} ${groupName} --help\` for a list of subcommands.\n`,
		);
		return 1;
	} catch (error) {
		if (isArgError(error)) {
			stderr.write(`${error.message}\n`);
			return 1;
		}
		throw error;
	}
}

function collectCommandSegments(argv: readonly string[]): string[] {
	const segments: string[] = [];
	for (const token of argv) {
		if (token.startsWith("-")) {
			break;
		}
		segments.push(token);
	}
	return segments;
}

function formatValidationError(error: ZodError): string {
	const firstIssue = error.issues[0];
	if (!firstIssue) {
		return `${error.message}\n`;
	}
	const path = firstIssue.path.length > 0 ? firstIssue.path.join(".") : "input";
	return `Invalid value for \"${path}\": ${firstIssue.message}\n`;
}

function isArgError(error: unknown): error is Error & { code?: string } {
	return (
		error instanceof Error &&
		Object.prototype.hasOwnProperty.call(error, "code") &&
		// @ts-ignore -- arg uses ERR_UNKNOWN_OPTION and friends
		// biome-ignore lint/suspicious/noExplicitAny: arg library error type
		typeof (error as any).code === "string"
	);
}

/** Which profile and endpoint a command's requests use; undefined when unresolvable. */
function describeAuthScope(
	context: Parameters<typeof resolveAuthForContext>[0],
): CliErrorAuthScope | undefined {
	try {
		const auth = resolveAuthForContext(context);
		return {
			profile: auth.profileName,
			apiUrl: auth.baseURL,
			...(auth.workspace ? { workspace: auth.workspace } : {}),
		};
	} catch {
		return undefined;
	}
}
