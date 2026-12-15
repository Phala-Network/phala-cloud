import type { CliApiClient } from "@/src/lib/client";
import {
	getRateLimitRetryDelayMs,
	sleepWithinDeadline,
} from "@/src/utils/rate-limit";
import {
	type GpuRentalOrder,
	type GpuRentalQuote,
	PhalaCloudError,
	safeGetGpuRentalOrder,
	safeListAllInstanceTypeFamilies,
} from "@phala/cloud";

/**
 * How `phala deploy --wait` follows a placed GPU rental order to its CVM. An
 * operator allocates the GPUs of a paid order, so the wait can be long.
 */
export const GPU_RENTAL_ORDER_WAIT = {
	pollIntervalMs: 15_000,
	timeoutMs: 60 * 60_000,
};

const ENDED_ORDER_STATUSES = new Set<GpuRentalOrder["status"]>([
	"teardown",
	"completed",
	"expired",
	"cancelled",
]);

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

/** Point a rental permission failure at the flag that avoids the order. */
export function addGpuRentalPermissionHint(error: unknown): unknown {
	if (!(error instanceof PhalaCloudError) || error.status !== 403) return error;
	Object.defineProperty(error, "message", {
		value: `${error.message}\nGPU instance types deploy as GPU rental orders by default. Pass --no-gpu-rental to deploy without a rental order.`,
		configurable: true,
		writable: true,
	});
	return error;
}

export type GpuRentalOrderCvm = {
	order: GpuRentalOrder;
	/** App ID or CVM ID that the CVM endpoints accept. */
	cvmRef: string;
};

export type GpuRentalOrderWait =
	| { kind: "cvm"; result: GpuRentalOrderCvm }
	/** The order cannot be read with this credential; it stays placed. */
	| { kind: "unreadable"; error: PhalaCloudError };

type Allocation = GpuRentalOrder["cvm_allocations"][number];

function allocationKey(allocation: Allocation): string {
	return `${allocation.allocated_at}|${allocation.cvm_id ?? ""}`;
}

/**
 * The CVM of the order's current allocation. Allocations released by a
 * rolled-back attempt stay listed, and an order turns `provisioning` before
 * its new allocation exists, so an allocation seen while the order held none
 * is never the current one.
 */
function currentCvmRef(
	order: GpuRentalOrder,
	released: Set<string>,
): string | undefined {
	if (order.status !== "provisioning" && order.status !== "active") {
		for (const allocation of order.cvm_allocations) {
			released.add(allocationKey(allocation));
		}
		return;
	}
	const latest = order.cvm_allocations
		.filter((allocation) => !released.has(allocationKey(allocation)))
		.reduce<Allocation | undefined>(
			(current, allocation) =>
				!current || allocation.allocated_at > current.allocated_at
					? allocation
					: current,
			undefined,
		);
	if (latest?.cvm_app_id) return latest.cvm_app_id;
	if (latest?.cvm_id !== null && latest?.cvm_id !== undefined) {
		return String(latest.cvm_id);
	}
	return undefined;
}

/**
 * Poll a placed order until it names its CVM. Ends with an error when the
 * order ends first or the wait times out; transient read failures retry.
 */
export async function waitForGpuRentalOrderCvm(
	client: CliApiClient,
	orderId: string,
	onProgress: (message: string) => void,
): Promise<GpuRentalOrderWait> {
	const { pollIntervalMs, timeoutMs } = GPU_RENTAL_ORDER_WAIT;
	const startedAt = Date.now();
	const deadline = startedAt + timeoutMs;
	let lastStatus: string | undefined;
	let rateLimitAttempt = 0;
	const released = new Set<string>();
	do {
		let delayMs = pollIntervalMs;
		const result = await safeGetGpuRentalOrder(client, { order_id: orderId });
		if (result.success) {
			rateLimitAttempt = 0;
			const order = result.data;
			if (order.status !== lastStatus) {
				lastStatus = order.status;
				const elapsed = Math.floor((Date.now() - startedAt) / 1000);
				onProgress(`  [${elapsed}s] order ${orderId}: ${order.status}`);
			}
			if (ENDED_ORDER_STATUSES.has(order.status)) {
				throw new Error(
					`GPU rental order ${orderId} ended with status ${order.status} before its CVM started.`,
				);
			}
			const cvmRef = currentCvmRef(order, released);
			if (cvmRef) return { kind: "cvm", result: { order, cvmRef } };
		} else {
			const { error } = result;
			// A response the schema rejects is not transient.
			if (!(error instanceof PhalaCloudError)) throw error;
			const { status } = error;
			if (status === 403 || status === 404) {
				return { kind: "unreadable", error };
			}
			const retryDelayMs = getRateLimitRetryDelayMs(error, rateLimitAttempt);
			if (retryDelayMs !== undefined) {
				rateLimitAttempt += 1;
				delayMs = retryDelayMs;
			} else if (status !== 0 && status !== 408 && status < 500) {
				throw error;
			}
		}
		await sleepWithinDeadline(delayMs, deadline);
	} while (Date.now() < deadline);
	throw new Error(
		`Stopped waiting for GPU rental order ${orderId} after ${Math.round(timeoutMs / 60_000)} minutes. The order stays placed; check it later with: ${gpuRentalOrderCheckCommand(orderId)}`,
	);
}
