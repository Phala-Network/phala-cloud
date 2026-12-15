import type { CommandContext } from "@/src/core/types";
import type { CliApiClient } from "@/src/lib/client";
import { normalizeCliError } from "@/src/utils/logger";
import {
	askPortPolicyQuestion,
	canConfirmInteractively,
} from "@/src/lib/port-policy-confirmation";
import {
	type GpuRentalQuote,
	PhalaCloudError,
	safeListAllInstanceTypeFamilies,
} from "@phala/cloud";

export function gpuRentalOrderCheckCommand(orderId: string): string {
	return `phala api /gpu-rental/orders/${orderId}`;
}

/**
 * Whether a new CVM may become a GPU rental order. An explicit
 * `--gpu-rental` / `--no-gpu-rental` wins; otherwise a GPU instance type from
 * the catalog opts in. Instance types the catalog does not list, or an
 * unreadable catalog, deploy as before, without rental terms.
 */
export async function resolveGpuRental(
	client: CliApiClient,
	options: { gpuRental?: boolean; instanceType?: string },
	onProgress: (message: string) => void,
): Promise<boolean> {
	if (options.gpuRental !== undefined) return options.gpuRental;
	if (!options.instanceType) return false;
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
	return `This deployment places a GPU rental order (${term}, $${quote.hourly_rate}/hour). Upfront charge: $${quote.upfront_charge} (provisioning fee $${quote.provisioning_fee}, prepaid usage $${quote.prepaid_usage}).`;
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

/** Point a rental permission failure at the flag that avoids the order. */
export function addGpuRentalPermissionHint(error: unknown): unknown {
	if (
		!(error instanceof PhalaCloudError) ||
		!isGpuRentalPermissionDenial(error)
	) {
		return error;
	}
	// The renderer prefers the API body over Error.message; carry the hint in
	// a new error that keeps the status, code and request ID.
	const { message, errorCode, requestId } = normalizeCliError(error);
	return new PhalaCloudError(
		`${message}\nGPU instance types deploy as GPU rental orders by default. Pass --no-gpu-rental to deploy without a rental order.`,
		{
			status: error.status,
			statusText: error.statusText,
			requestId,
			code: errorCode,
		},
	);
}
