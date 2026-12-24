import type { z } from "zod";
import type { CvmIdInput } from "@phala/cloud";
import type { RuntimeProjectConfig } from "@/src/utils/project-config";

export type CommandPath = readonly string[];

export type CommandStability = "stable" | "unstable" | "deprecated";

export interface CommandArgument {
	readonly name: string;
	readonly description?: string;
	readonly required?: boolean;
	readonly variadic?: boolean;
	readonly target?: string;
}

export type CommandOptionValueType =
	"string" | "number" | "boolean" | "string[]" | "number[]";

export interface CommandOption {
	readonly name: string;
	readonly description?: string;
	readonly shorthand?: string;
	readonly argumentName?: string;
	readonly type: CommandOptionValueType;
	readonly deprecated?: boolean;
	readonly hidden?: boolean;
	/**
	 * Optional grouping hint for help output.
	 * When omitted, the option will be treated as "basic" unless deprecated is detected.
	 */
	readonly group?: "basic" | "advanced" | "deprecated";
	/**
	 * Optional long aliases (e.g. `--token` for `--api-token`).
	 */
	readonly aliases?: readonly string[];
	/**
	 * When provided, `--<negatedName>` acts as a negated boolean for this option.
	 */
	readonly negatedName?: string;
	/**
	 * Optional property name override. Defaults to camelCase of `name`.
	 */
	readonly target?: string;
}

export interface CommandExample {
	readonly name: string;
	readonly value: string;
}

export interface CommandPassThrough {
	readonly description: string;
	readonly examples?: readonly string[];
}

export interface CommandMeta {
	readonly name: string;
	readonly description: string;
	readonly stability: CommandStability;
	/**
	 * Optional category used only for help output grouping.
	 */
	readonly category?:
		| "deploy"
		| "manage"
		| "cvm-ops"
		| "profile"
		| "advanced"
		| "deprecated";
	readonly aliases?: readonly string[];
	readonly arguments?: readonly CommandArgument[];
	readonly options?: readonly CommandOption[];
	/** The handler can send an unlisted API date directly to its SDK action. */
	readonly allowUnlistedApiVersion?: boolean;
	/** Select a specific VM instead of an app, using a terminal. */
	readonly interactiveCvmSelection?: {
		readonly identifier: "uuid";
		readonly skipWhenOption?: string;
	};
	/**
	 * Name of an option that switches the command into offline mode: when the
	 * option is present, the dispatcher skips the npm update check and any
	 * interactive CVM selection. The command schema must reject combining that
	 * option with --interactive.
	 */
	readonly offlineWhenOption?: string;
	readonly passThrough?: CommandPassThrough;
	readonly examples?: readonly CommandExample[];
}

export interface CommandGlobalOptions {
	readonly apiToken?: string;
	readonly json: boolean;
	readonly interactive: boolean;
	readonly profile?: string;
	readonly apiVersion?: string;
	/** Request timeout in seconds (overrides SDK default). */
	readonly timeout?: number;
}

export interface CommandContext {
	readonly argv: readonly string[];
	readonly rawFlags: Record<string, unknown>;
	readonly rawPositionals: readonly string[];
	readonly cwd: string;
	readonly env: NodeJS.ProcessEnv;
	readonly stdout: NodeJS.WriteStream;
	readonly stderr: NodeJS.WriteStream;
	readonly stdin: NodeJS.ReadStream;
	readonly projectConfig: RuntimeProjectConfig;
	readonly globalOptions?: CommandGlobalOptions;
	readonly cli?: {
		readonly executableName: string;
		readonly packageName: string;
		readonly packageVersion: string;
		readonly runtime: "node" | "bun";
	};

	/**
	 * Parsed CVM identifier (optional)
	 * Automatically parsed from input.cvmId using SDK's CvmIdSchema
	 * Populated when:
	 * - input.cvmId is provided: parsed as { id: cvmId }
	 * - input.cvmId is empty + input.interactive is true: prompts user to select CVM
	 * - Otherwise: undefined (command should fail with "No CVM ID provided")
	 */
	readonly cvmId?: CvmIdInput;

	/**
	 * Output success result. In JSON mode, outputs {success: true, ...data} to stdout.
	 * In human mode, outputs success message to stdout.
	 */
	success(data: unknown): void;

	/**
	 * Output failure result and exit. In JSON mode, outputs {success: false, error: ...} to stdout.
	 * In human mode, outputs error message to stderr.
	 */
	fail(message: string, details?: unknown): void;

	/**
	 * Normalize and present an API/local error exactly once.
	 * JSON mode writes one object to stdout; human mode writes one block to stderr.
	 * Does not throw; callers should return 1 immediately.
	 */
	failWithError(
		error: unknown,
		options?: {
			readonly operation?: string;
			readonly debug?: boolean;
			readonly guidance?: string;
		},
	): void;
}

export interface CommandDefinition<Schema extends z.ZodType = z.ZodType> {
	readonly path: CommandPath;
	readonly meta: CommandMeta;
	readonly schema: Schema;
	readonly run: CommandHandler<Schema>;
}

export type CommandHandler<Schema extends z.ZodType> = (
	input: Readonly<InferCommandInput<Schema>>,
	context: CommandContext,
) => Promise<number | undefined> | number | undefined;

export type InferCommandInput<Schema extends z.ZodType> = z.infer<Schema>;

export interface CommandGroup {
	readonly path: CommandPath;
	readonly meta: Omit<CommandMeta, "options"> & {
		readonly options?: readonly CommandOption[];
	};
}

export type RegistryEntry = CommandDefinition | CommandGroup;
