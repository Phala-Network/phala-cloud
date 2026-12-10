import type { FetchOptions } from "ofetch";
import { z } from "zod";
import { type Client, type SafeResult } from "../../client";
import type { ApiVersion } from "../../types/client";
import { OptionalCvmFinalityWaitSchema } from "../../types/cvm_finality";
import type { CommitCvmProvisionResponse } from "../../types/version-mappings";

/**
 * Commit CVM Provision (Create CVM from provisioned data)
 *
 * This action creates a CVM using previously provisioned data and encrypted environment variables.
 * It MUST be called after `provisionCvm` to complete the CVM deployment process.
 *
 * ## Two-Step Deployment Flow
 *
 * 1. **Provision** (`provisionCvm`): Prepares resources and returns `compose_hash` (and `app_id` for PHALA KMS)
 * 2. **Commit** (this function): Creates the actual CVM using provisioned data
 *
 * ## KMS Type and app_id Source
 *
 * The `app_id` source depends on the KMS type used during provisioning:
 *
 * - **PHALA KMS** (default): `app_id` is obtained from centralized KMS - returned by `provisionCvm()`
 * - **ETHEREUM/BASE KMS** (on-chain): `app_id` must be obtained by deploying your contract and interacting with the on-chain KMS - NOT provided by `provisionCvm()`
 *
 * @example
 * ```typescript
 * import { createClient, provisionCvm, commitCvmProvision } from '@phala/cloud'
 *
 * const client = createClient();
 *
 * // Example 1: PHALA KMS (default - app_id from provision)
 * const provision = await provisionCvm(client, {
 *   name: "my-cvm",
 *   instance_type: "tdx.small",
 *   kms: "phala",  // or omit for default
 *   compose_file: { docker_compose_file: "..." },
 * });
 *
 * // app_id is provided by provision API
 * const cvm = await commitCvmProvision(client, {
 *   app_id: provision.app_id,           // From provision response
 *   compose_hash: provision.compose_hash,
 *   encrypted_env: "...",
 * });
 *
 * // Example 2: On-chain KMS (app_id from contract deployment)
 * const provision = await provisionCvm(client, {
 *   name: "my-cvm",
 *   instance_type: "tdx.small",
 *   kms: "eth",  // or "fast-eth", "base" for on-chain networks
 *   compose_file: { docker_compose_file: "..." },
 * });
 *
 * // Step 1: Deploy your contract and get app_id from on-chain KMS
 * const contractTx = await deployContract({
 *   kmsContract: "0x...",
 *   // ... contract deployment params
 * });
 * const appId = await getAppIdFromKms(contractTx);
 *
 * // Step 2: Commit with app_id from on-chain interaction
 * const cvm = await commitCvmProvision(client, {
 *   app_id: appId,                        // From on-chain KMS, NOT from provision
 *   compose_hash: provision.compose_hash, // From provision response
 *   contract_address: "0x123...",         // Your deployed contract
 *   deployer_address: "0x456...",         // Deployer address
 * });
 * ```
 *
 * ## Returns
 *
 * A CVM or a `CreatedGpuRentalOrder` when the provision returned a rental quote.
 * Use `isCreatedGpuRentalOrder` before accessing CVM-specific fields.
 * If payment is required, this throws `GpuRentalPaymentRequiredError`. Show its
 * `payment.payment_url` and use `getGpuRentalStageStatus` to check the order status.
 *
 * ## Required Parameters
 *
 * - **token**: One-time commit token from the `provisionCvm()` response (preferred).
 *   When sent, `app_id` and `compose_hash` are resolved server-side from the token.
 * - **app_id**: Application identifier (legacy commit; optional when `token` is sent)
 *   - For PHALA KMS: Use `provision.app_id` from `provisionCvm()` response
 *   - For ETHEREUM/BASE KMS (on-chain): Obtain from your on-chain KMS contract deployment
 * - **compose_hash**: From `provisionCvm()` response (legacy commit; optional when `token` is sent)
 *
 * ## Optional Parameters
 *
 * - **encrypted_env**: Hex-encoded encrypted environment variables
 * - **env_keys**: List of environment variable keys to allow
 * - **transaction_hash**: On-chain registration transaction hash, if available.
 *   A response with `finality_wait` means that the CVM has been accepted but must wait before starting.
 * - **contract_address**: On-chain KMS contract address (required for on-chain KMS)
 * - **deployer_address**: Deployer address for on-chain verification (required for on-chain KMS)
 *
 * ## Idempotency
 *
 * This endpoint is idempotent: submitting the same `app_id` + `compose_hash`
 * again returns the existing CVM (safe retry after network timeout). A different
 * `compose_hash` for the same `app_id` throws a `ResourceError` with error code
 * `ERR-03-007` (`CVM_APP_ID_CONFLICT`, HTTP 409).
 *
 * ```typescript
 * import { isAppIdConflictError } from '@phala/cloud'
 *
 * try {
 *   const cvm = await commitCvmProvision(client, payload)
 * } catch (error) {
 *   if (isAppIdConflictError(error)) {
 *     // app_id already used with a different compose_hash
 *   }
 * }
 * ```
 *
 * ## Schema Parameter
 *
 * - **Type:** `ZodSchema | false`
 * - **Default:** `CommitCvmProvisionSchema`
 *
 * Schema to validate the response. Use `false` to return raw data without validation.
 *
 * ```typescript
 * // Use default schema
 * const result = await commitCvmProvision(client, payload)
 *
 * // Return raw data without validation
 * const raw = await commitCvmProvision(client, payload, { schema: false })
 *
 * // Use custom schema
 * const customSchema = z.object({ id: z.number(), name: z.string() })
 * const custom = await commitCvmProvision(client, payload, { schema: customSchema })
 * ```
 *
 * ## Safe Version
 *
 * Use `safeCommitCvmProvision` for error handling without exceptions:
 *
 * ```typescript
 * import { safeCommitCvmProvision } from '@phala/cloud'
 *
 * const result = await safeCommitCvmProvision(client, payload)
 * if (result.success) {
 *   console.log(result.data)
 * } else {
 *   if ("isRequestError" in result.error) {
 *     console.error(`HTTP ${result.error.status}: ${result.error.message}`)
 *   } else {
 *     console.error(`Validation error: ${result.error.issues}`)
 *   }
 * }
 * ```
 */

// Zod schema definition (align with backend VMSchema)
const CommitCvmProvisionBaseSchema = z
  .object({
    name: z.string(),
    status: z.string(),
    correlation_id: z.string().nullish(),
    finality_wait: OptionalCvmFinalityWaitSchema,
    teepod_id: z.number(),
    teepod: z
      .object({
        id: z.number(),
        name: z.string(),
      })
      .nullable(),
    app_id: z.string().nullable(),
    vm_uuid: z.string().nullable(),
    instance_id: z.string().nullable(),
    // Deprecated fields - will be removed in next API version
    app_url: z.string().nullable().default(null),
    base_image: z.string().nullable(),
    vcpu: z.number(),
    memory: z.number(),
    disk_size: z.number(),
    // Legacy composes return integer 2; dstack 0.6.0+ returns string "3".
    manifest_version: z.union([z.number(), z.string()]).nullable().default(2),
    version: z.string().nullable().default("1.0.0"),
    runner: z.string().nullable().default("docker-compose"),
    docker_compose_file: z.string().nullable(),
    features: z.array(z.string()).nullable().default(["kms", "tproxy-net"]),
    created_at: z.string(),
    encrypted_env_pubkey: z.string().nullable().optional(),
    app_auth_contract_address: z.string().nullable().optional(),
    deployer_address: z.string().nullable().optional(),
    // Plaintext launch token this create stored on a new app. Returned only here, once.
    launch_token: z.string().nullable().optional(),
  })
  .passthrough();

export const CommitCvmProvisionV20260121Schema = CommitCvmProvisionBaseSchema.extend({
  id: z.number(),
  user_id: z.number().nullable(),
});
export type CommitCvmProvisionV20260121 = z.infer<typeof CommitCvmProvisionV20260121Schema>;

export const CommitCvmProvisionV20260522Schema = CommitCvmProvisionBaseSchema.extend({
  id: z.string(),
  user_id: z.string().nullable(),
});
export type CommitCvmProvisionV20260522 = z.infer<typeof CommitCvmProvisionV20260522Schema>;

export const CreatedGpuRentalOrderSchema = z.object({
  order_id: z.string().min(1),
  status: z.literal("pending"),
  deployment_name: z.string(),
  requested_start_time: z.string().nullish(),
  upfront_charge: z.string(),
  provisioning_fee: z.string(),
  launch_token: z.string().nullish(),
});
export type CreatedGpuRentalOrder = z.infer<typeof CreatedGpuRentalOrderSchema>;

export function isCreatedGpuRentalOrder(
  result: CommitCvmProvisionResponse<ApiVersion>,
): result is CreatedGpuRentalOrder {
  return "order_id" in result && typeof result.order_id === "string";
}

export const GpuRentalStageStatusSchema = z.object({
  status: z.enum([
    "staged",
    "pending",
    "provisioning",
    "active",
    "teardown",
    "completed",
    "expired",
    "cancelled",
  ]),
  order_id: z.string().min(1).nullish(),
});
export type GpuRentalStageStatus = z.infer<typeof GpuRentalStageStatusSchema>;

/** Read the payment status once. The poll URL is a same-origin, token-bearing API path. */
export async function getGpuRentalStageStatus(
  client: Client<ApiVersion>,
  pollUrl: string,
  options?: { signal?: AbortSignal },
): Promise<GpuRentalStageStatus> {
  if (!/^\/api\/v1\/gpu-rental\/stages\/[A-Za-z0-9_-]+\/status$/.test(pollUrl)) {
    throw new Error("Invalid GPU rental payment status URL.");
  }
  const { baseURL, onRequest } = client.config;
  if (!baseURL) throw new Error("Missing API base URL.");
  const location = globalThis.location;
  const origin = location ? new URL(baseURL, location.href) : new URL(baseURL);
  const url = new URL(pollUrl, origin).href;
  const hooks = Array.isArray(onRequest) ? onRequest : onRequest ? [onRequest] : [];
  function omitAuth(options: FetchOptions) {
    const headers = new Headers(options.headers);
    for (const header of ["X-API-Key", "Authorization", "Cookie", "X-Phala-Workspace"]) {
      headers.delete(header);
    }
    options.headers = headers;
    options.credentials = "omit";
  }

  return GpuRentalStageStatusSchema.parse(
    await client.get(url, {
      credentials: "omit",
      retry: false,
      signal: options?.signal,
      // ofetch replaces its default hook for this request. Run the configured
      // hooks as a guest, then restore the validated destination and guest credentials.
      async onRequest(context) {
        const hookContext = { ...context, options: { ...context.options } };
        omitAuth(hookContext.options);
        for (const hook of hooks) await hook(hookContext);

        // Keep the transport context separate from objects retained by hooks.
        const guestOptions = { ...hookContext.options, retry: false as const };
        delete guestOptions.baseURL;
        delete guestOptions.query;
        delete guestOptions.params;
        omitAuth(guestOptions);
        if (options?.signal) {
          options.signal.throwIfAborted();
          guestOptions.signal = options.signal;
        }
        context.request = url;
        context.options = guestOptions;
      },
    }),
  );
}

export const CommitCvmProvisionAnySchema = z.union([
  CreatedGpuRentalOrderSchema,
  CommitCvmProvisionV20260121Schema,
  CommitCvmProvisionV20260522Schema,
]);
export const CommitCvmProvisionSchema = z.union([
  CreatedGpuRentalOrderSchema,
  CommitCvmProvisionV20260522Schema,
]);
export type CommitCvmProvision = z.infer<typeof CommitCvmProvisionSchema>;

// Request schema
export const CommitCvmProvisionRequestSchema = z
  .object({
    encrypted_env: z.string().optional().nullable(),
    /**
     * One-time commit token returned by `provisionCvm`. When present, the backend
     * resolves app_id and compose_hash from the token; sending them anyway is
     * accepted as long as they match the token.
     */
    token: z.string().optional(),
    app_id: z.string().optional(),
    compose_hash: z.string().optional(),
    transaction_hash: z.string().optional(),
    /** @deprecated Identifies a KMS node, not the on-chain KMS contract. Use kms_contract_id. */
    kms_id: z.string().optional(),
    kms_contract_id: z.union([z.string(), z.number()]).optional(),
    contract_address: z.string().optional(),
    deployer_address: z.string().optional(),
    env_keys: z.array(z.string()).optional().nullable(),
  })
  .passthrough();

export type CommitCvmProvisionRequest = z.infer<typeof CommitCvmProvisionRequestSchema>;

function getSchemaForVersion(version: ApiVersion) {
  return version === "2026-01-21"
    ? z.union([CreatedGpuRentalOrderSchema, CommitCvmProvisionV20260121Schema])
    : CommitCvmProvisionSchema;
}

export function commitCvmProvision<V extends ApiVersion>(
  client: Client<V>,
  payload: CommitCvmProvisionRequest,
): Promise<CommitCvmProvisionResponse<V>>;
export async function commitCvmProvision<V extends ApiVersion>(
  client: Client<V>,
  payload: CommitCvmProvisionRequest,
): Promise<CommitCvmProvisionResponse<V>> {
  const response = await client.post("/cvms", payload);
  return getSchemaForVersion(client.config.version).parse(
    response,
  ) as CommitCvmProvisionResponse<V>;
}

export function safeCommitCvmProvision<V extends ApiVersion>(
  client: Client<V>,
  payload: CommitCvmProvisionRequest,
): Promise<SafeResult<CommitCvmProvisionResponse<V>>>;
export async function safeCommitCvmProvision<V extends ApiVersion>(
  client: Client<V>,
  payload: CommitCvmProvisionRequest,
): Promise<SafeResult<CommitCvmProvisionResponse<V>>> {
  try {
    const data = await commitCvmProvision(client, payload);
    return { success: true, data };
  } catch (error) {
    if (error && typeof error === "object" && ("status" in error || "issues" in error)) {
      return { success: false, error } as SafeResult<CommitCvmProvisionResponse<V>>;
    }
    return {
      success: false,
      error: {
        name: "Error",
        message: error instanceof Error ? error.message : String(error),
      },
    } as SafeResult<CommitCvmProvisionResponse<V>>;
  }
}
