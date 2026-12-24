import type { CommandContext } from "@/src/core/types";
import type { CliApiClient } from "@/src/lib/client";
import type { ResolvedAuth } from "@/src/utils/credentials";
import { normalizeCliError } from "@/src/utils/logger";
import {
	askPortPolicyQuestion,
	canConfirmInteractively,
} from "@/src/lib/port-policy-confirmation";
import {
	type GpuRentalQuote,
	PhalaCloudError,
	ResourceError,
	safeListAllInstanceTypeFamilies,
} from "@phala/cloud";

/**
 * A `phala api` command for a GPU rental order path that runs under the
 * profile the deploy used. A profile chosen by --profile, PHALA_CLOUD_PROFILE
 * or phala.toml is spelled out, because the command run on its own resolves
 * the current profile, which may belong to another workspace.
 */
export function gpuRentalOrdersCommand(
	auth: ResolvedAuth,
	path: string,
): string {
	const command = `phala api ${path}`;
	if (auth.profileSource === "current" || auth.profileSource === "default") {
		return command;
	}
	const profile = /^[A-Za-z0-9._@-]+$/.test(auth.profileName)
		? auth.profileName
		: `'${auth.profileName.replaceAll("'", `'\\''`)}'`;
	return `${command} --profile ${profile}`;
}

/**
 * Whether a new CVM may become a GPU rental order. An explicit
 * `--gpu-rental` / `--no-gpu-rental` wins; otherwise a GPU instance type from
 * the catalog opts in. Instance types the catalog does not list, an
 * unreadable catalog, or --generate-launch-token (a rental launch takes only
 * a supplied launch token) deploy as before, without rental terms.
 */
export async function resolveGpuRental(
	client: CliApiClient,
	options: {
		gpuRental?: boolean;
		instanceType?: string;
		generateLaunchToken?: boolean;
	},
	onProgress: (message: string) => void,
): Promise<boolean> {
	if (options.gpuRental !== undefined) return options.gpuRental;
	if (!options.instanceType || options.generateLaunchToken) return false;
	const catalog = await safeListAllInstanceTypeFamilies(client);
	if (!catalog.success) {
		onProgress(
			`Could not check whether instance type ${options.instanceType} uses a GPU (${catalog.error.message}); deploying without a GPU rental order. Pass --gpu-rental to place one.`,
		);
		return false;
	}
	return catalog.data.result.some((family) =>
		family.items.some(
			(item) => item.id === options.instanceType && item.requires_gpu,
		),
	);
}

export function describeGpuRentalQuote(quote: GpuRentalQuote): string {
	const term =
		quote.plan === "commitment" && quote.commitment_days
			? `a ${quote.commitment_days}-day commitment`
			: "on demand";
	const funding =
		Number(quote.shortfall) > 0
			? `Your available balance ($${quote.available_balance}) does not cover it, so the full upfront charge of $${quote.upfront_charge} is paid by card through a payment link. Your balance is not used.`
			: `It is paid from your balance (available: $${quote.available_balance}).`;
	return `This deployment places a GPU rental order (${term}, $${quote.hourly_rate}/hour). Upfront charge: $${quote.upfront_charge} (provisioning fee $${quote.provisioning_fee}, prepaid usage $${quote.prepaid_usage}). ${funding}`;
}

/**
 * Ask before a launch becomes a GPU rental order. Only an interactive
 * terminal asks; `--yes`, JSON output and scripts place the order as before.
 */
export async function confirmGpuRentalOrder(
	context: CommandContext,
	options: { yes?: boolean; json?: boolean },
): Promise<boolean> {
	if (
		options.yes ||
		!canConfirmInteractively(context, options.json !== false)
	) {
		return true;
	}
	return await askPortPolicyQuestion(context, "Place this GPU rental order?");
}

const GPU_RENTAL_PERMISSION = "GpuRentalPermission.CREATE";
const GPU_RENTAL_SCOPE = "gpu_rental:write";
const GPU_RENTAL_VERIFICATION =
	"Account verification is required to create GPU rental orders";

/**
 * Whether prepare refused the rental itself: the workspace role or API key
 * lacks the rental permission or scope, or the account is not verified.
 */
function isGpuRentalPermissionDenial(error: PhalaCloudError): boolean {
	if (error.status !== 403) return false;
	if (error.message.includes(GPU_RENTAL_VERIFICATION)) return true;
	const { structuredDetails } = error as {
		structuredDetails?: Array<{ field?: string; value?: unknown }>;
	};
	return (structuredDetails ?? []).some(
		({ field, value }) =>
			(field === "permission" && value === GPU_RENTAL_PERMISSION) ||
			(field === "required_scopes" &&
				Array.isArray(value) &&
				value.includes(GPU_RENTAL_SCOPE)),
	);
}

const NO_GPU_RENTAL_HINT =
	"GPU instance types deploy as GPU rental orders by default. Pass --no-gpu-rental to deploy without a rental order.";

/**
 * Point a rental permission failure at the flag that avoids the order. The
 * error keeps its class, message, code, details and suggestions; the hint is
 * one more suggestion.
 */
export function addGpuRentalPermissionHint(error: unknown): unknown {
	if (
		!(error instanceof PhalaCloudError) ||
		!isGpuRentalPermissionDenial(error)
	) {
		return error;
	}
	if (error instanceof ResourceError) {
		Object.defineProperty(error, "suggestions", {
			value: [...(error.suggestions ?? []), NO_GPU_RENTAL_HINT],
			configurable: true,
			writable: true,
		});
		return error;
	}
	// An unstructured denial has only its text: keep it as the message.
	const { message } = normalizeCliError(error);
	Object.defineProperty(error, "detail", {
		value: { message, suggestions: [NO_GPU_RENTAL_HINT] },
		configurable: true,
		writable: true,
	});
	return error;
}
