import { z } from "zod";
import { type Client } from "../../client";
import {
  ComposeRequirementsSchema,
  ComposeRunnerSchema,
  InitScriptSlugSchema,
  PortPolicySchema,
  VerityVolumeSchema,
  validateComposePayloadSize,
} from "../../types/app_compose";
import { KmsInfoSchema } from "../../types/kms_info";
import { defineAction } from "../../utils/define-action";
import { isValidHostname } from "../../utils/hostname";

/**
 * Provision a CVM
 *
 * Performs a pre-deployment eligibility check, validating whether the requested resources
 * are available and the user has sufficient permissions to deploy. Returns provision data
 * including `app_id`, encryption public key (`app_env_encrypt_pubkey`), and `compose_hash`
 * required for the subsequent `commitCvmProvision` call.
 *
 * ## Automatic Resource Selection
 *
 * The new matching engine automatically selects optimal resources based on your requirements:
 * - **Node Selection**: Specify `node` or `region`, or omit both for automatic best-match selection
 * - **OS Image**: Specify exact image name or let system choose the latest stable version
 * - **KMS**: Choose KMS contract via `kms` slug parameter (defaults to `"phala"`, e.g., `"phala"`, `"eth"`, `"fast-eth"`, `"base"`)
 *
 * @example
 * ```typescript
 * import { createClient, provisionCvm, commitCvmProvision } from '@phala/cloud'
 *
 * const client = createClient();
 *
 * // Example 1: Minimal configuration with auto-selection
 * const provision = await provisionCvm(client, {
 *   name: 'my-app',              // Unique in workspace level
 *   instance_type: 'tdx.small',
 *   compose_file: {
 *     docker_compose_file: `
 * services:
 *   demo:
 *     image: leechael/phala-cloud-bun-starter:latest
 *     ports:
 *       - "80:3000"
 *     volumes:
 *       - /var/run/dstack.sock:/var/run/dstack.sock
 * `,
 *   },
 * });
 *
 * // Example 2: With region preference
 * const provision = await provisionCvm(client, {
 *   name: 'my-app',
 *   instance_type: 'tdx.medium',
 *   region: 'us-east',            // Filter by region
 *   compose_file: { /* ... *\/ },
 * });
 *
 * // Example 3: With specific node and KMS type
 * const provision = await provisionCvm(client, {
 *   name: 'my-app',
 *   node: 'usw5',                 // Specific node
 *   kms: 'phala',                 // KMS contract slug (e.g., 'phala', 'eth', 'fast-eth', 'base')
 *   disk_size: 40,
 *   image: 'dstack-0.5.5',
 *   compose_file: { /* ... *\/ },
 * });
 *
 * // Example 4: Manual nonce specification (Advanced - PHALA KMS only)
 * import { nextAppIds } from '@phala/cloud';
 *
 * // Step 1: Predict next available app_id and nonce
 * const prediction = await nextAppIds(client, { counts: 1 });
 * const { app_id, nonce } = prediction.app_ids[0];
 *
 * console.log(`Predicted app_id: ${app_id}, nonce: ${nonce}`);
 *
 * // Step 2: Provision with the predicted nonce and app_id
 * const provision = await provisionCvm(client, {
 *   name: 'my-app-with-manual-nonce',
 *   instance_type: 'tdx.small',
 *   kms: 'phala',                 // Required: only works with centralized PHALA KMS
 *   nonce: nonce,                 // Use predicted nonce
 *   app_id: app_id,               // Use predicted app_id
 *   compose_file: { /* ... *\/ },
 * });
 *
 * console.log(provision.app_id);
 * console.log(provision.token); // Required for commitCvmProvision
 * ```
 *
 * ## Required Parameters
 *
 * - **name**: CVM instance name
 * - **compose_file**: App compose with `docker_compose_file` (or `bash_script` for the
 *   `bash` runner). Alternatively send **compose_file_raw**, a whole app-compose JSON
 *   string, instead of `compose_file` (never both; needs the `compose_advanced` feature flag).
 *
 * ## Optional Parameters
 *
 * ### Instance Type
 * - **instance_type**: Instance type identifier (default: "tdx.small")
 *   - Use `listAllInstanceTypeFamilies()` or `listFamilyInstanceTypes()` to discover available types
 *   - Examples: "tdx.small", "tdx.medium", "tdx.large"
 *   - Omit to use the default small instance type
 *
 * ### Manual Nonce Specification (Advanced - PHALA KMS only)
 * - **nonce**: User-specified nonce for deterministic app_id generation
 * - **app_id**: Expected app_id (must match the nonce)
 * - Workflow:
 *   1. Call `nextAppIds()` to predict available app_ids and nonces
 *   2. Use the predicted `nonce` and `app_id` in provision request
 *   3. System validates that the app_id matches the nonce
 * - When `nonce` is provided:
 *   - `app_id` MUST also be provided
 *   - Only works with PHALA KMS type
 *   - Use case: Predicting app_id before deployment for smart contract integration
 * - If both omitted, system automatically generates the next available nonce
 *
 * ### Node Selection (all optional - system auto-selects if omitted)
 * - **node**: Physical node name to deploy on
 * - **region**: Region preference (e.g., "us-east", "eu-west")
 * - If both omitted, system automatically selects the best available node
 *
 * ### OS Image Selection
 * - **image**: OS image name (optional)
 *   - Omit to let the system automatically select the latest stable image
 *   - Specify a specific image name if needed (e.g., "dstack-0.5.5")
 *
 * ### KMS Configuration
 * - **kms**: KMS contract slug - `"phala"` (default), `"eth"`, `"fast-eth"`, or `"base"`
 * - **kms_contract**: (Advanced) Specific KMS contract address
 *   - Omit to let the system automatically select an appropriate KMS contract
 *   - Specify only when: migrating KMS contracts, or selecting a specific contract on networks with multiple deployments
 *
 * ### Other Options
 * - **disk_size**: Disk size in GB (optional)
 *   - Each instance type has a default disk size
 *   - Specify only if you need a different size than the default
 * - **env_keys**: List of allowed environment variable keys
 * - **listed**: Whether the CVM is publicly listed (default: false)
 * - **init_scripts**: Names of init scripts provided by Phala Cloud, such as `docker_cleanup`.
 *   Phala Cloud owns the list and the run order; see `getCvmInitScripts`
 * - **launch_token**: Launch token (at least 32 bytes) the guest checks on every boot;
 *   Phala Cloud writes its hash into `compose_file.requirements.launch_token_hash`
 * - **generate_launch_token**: Let Phala Cloud generate the token for a new app; it is
 *   returned once, as `launch_token` in the `commitCvmProvision` response
 * - **annotations**: Host-side key/value metadata (needs the `cvm_annotations` feature flag)
 * - **gpu_rental**: Rental terms to use if no matching GPU is available for immediate creation
 *
 * ## Returns
 *
 * Provision data object containing:
 * - **app_id**: Application identifier (required for commit step)
 * - **app_env_encrypt_pubkey**: Public key for encrypting environment variables
 * - **compose_hash**: Hash identifying this provision
 * - **token**: One-time token required for the create commit
 * - **device_id**: Device identifier for attestation
 * - **fmspc**: Firmware Security Patch Configuration value
 * - **os_image_hash**: Hash of the selected OS image
 * - **instance_type**: The matched instance type identifier
 * - **gpu_rental_quote**: Upfront charges and the balance shortfall when the server offers a rental
 *
 * ## Safe Version
 *
 * Use `safeProvisionCvm` for error handling without exceptions:
 *
 * ```typescript
 * const result = await safeProvisionCvm(client, app_compose);
 * if (result.success) {
 *   console.log(result.data.app_id);
 *   console.log(result.data.compose_hash);
 * } else {
 *   console.error('Failed to provision CVM:', result.error.message);
 * }
 * ```
 */

const GpuRentalPlanSchema = z.enum(["on_demand", "commitment"]);

export const GpuRentalLaunchOptionsSchema = z.strictObject({
  sku_price_id: z.string().nullish(),
  plan: GpuRentalPlanSchema.nullish(),
  commitment_days: z.number().int().positive().nullish(),
  auto_renew: z.boolean().optional(),
  requested_start_time: z.string().datetime({ offset: true }).nullish(),
});
export type GpuRentalLaunchOptions = z.infer<typeof GpuRentalLaunchOptionsSchema>;

export const GpuRentalQuoteSchema = z.object({
  is_rental_order: z.literal(true),
  sku_price_id: z.string(),
  region: z.string().nullish(),
  plan: GpuRentalPlanSchema,
  commitment_days: z.number().int().nullish(),
  hourly_rate: z.string(),
  provisioning_fee: z.string(),
  included_disk_gb: z.number().int().nonnegative().optional(),
  prepaid_usage: z.string(),
  upfront_charge: z.string(),
  available_balance: z.string(),
  shortfall: z.string(),
});
export type GpuRentalQuote = z.infer<typeof GpuRentalQuoteSchema>;

// Zod schema definition (align with backend, use .optional()/.nullable() for optional fields)
export const ProvisionCvmSchema = z
  .object({
    app_id: z.string().nullable().optional(),
    app_env_encrypt_pubkey: z.string().nullable().optional(),
    compose_hash: z.string(),
    kms_info: KmsInfoSchema.nullable().optional(),
    fmspc: z.string().nullable().optional(),
    device_id: z.string().nullable().optional(),
    os_image_hash: z.string().nullable().optional(),
    instance_type: z.string().nullable().optional(),
    token: z.string().min(1),
    gpu_rental_quote: GpuRentalQuoteSchema.nullish(),
    teepod_id: z.number().nullable().optional(),
    node_id: z.number().nullable().optional(),
    /** @deprecated Identifies a KMS node, not the on-chain KMS contract. Use kms_contract_id. */
    kms_id: z.string().nullable().optional(),
    kms_contract_id: z.union([z.string(), z.number()]).nullable().optional(),
  })
  .passthrough();

export type ProvisionCvm = z.infer<typeof ProvisionCvmSchema>;

// Request schema (for reference, not used directly in function signature)
const NAME_VALIDATION_MESSAGE =
  "Name must be 5-63 characters, start with letter, and contain only letters/numbers/hyphens";
export const ProvisionCvmRequestSchema = z
  .object({
    node: z.string().min(1).optional(),
    region: z.string().optional(), // optional - region filter for auto-selection
    name: z
      .string()
      .min(5, NAME_VALIDATION_MESSAGE)
      .max(63, NAME_VALIDATION_MESSAGE)
      .refine((val) => isValidHostname(val), NAME_VALIDATION_MESSAGE),
    instance_type: z.string().optional(), // optional, defaults to "tdx.small" when no resource params specified
    gpu_rental: GpuRentalLaunchOptionsSchema.nullish(),
    image: z.string().optional(),
    vcpu: z.number().optional(), // deprecated, use instance_type instead
    memory: z.number().optional(), // deprecated, use instance_type instead
    disk_size: z.number().optional(),
    compose_file: z
      .object({
        allowed_envs: z.array(z.string()).optional(),
        pre_launch_script: z.string().optional(),
        docker_compose_file: z.string().optional(),
        name: z.string().optional().default(""), // optional with default empty string
        kms_enabled: z.boolean().optional(),
        gateway_enabled: z.boolean().optional(), // recommended
        tproxy_enabled: z.boolean().optional(), // deprecated, for compatibility
        local_key_provider_enabled: z.boolean().optional(),
        key_provider: z.enum(["none", "kms", "local", "tpm"]).optional(),
        key_provider_id: z.string().optional(),
        public_logs: z.boolean().optional(),
        public_sysinfo: z.boolean().optional(),
        public_tcbinfo: z.boolean().optional(),
        no_instance_id: z.boolean().optional(),
        secure_time: z.boolean().optional(),
        storage_fs: z.enum(["ext4", "zfs"]).optional(),
        swap_size: z.string().nullable().optional(),
        port_policy: PortPolicySchema.optional(),
        // docker-compose by default; bash and nerdctl-compose need the
        // compose_advanced feature flag.
        runner: ComposeRunnerSchema.optional(),
        // Script the bash runner runs instead of docker_compose_file.
        bash_script: z.string().nullable().optional(),
        requirements: ComposeRequirementsSchema.nullable().optional(),
        // dstack >= 0.6.0 fields; null means unset, as when omitted.
        storage_discard: z.boolean().nullable().optional(),
        event_log_version: z
          .union([z.literal(1), z.literal(2)])
          .nullable()
          .optional(),
        snapshotter: z.enum(["overlayfs", "stargz"]).nullable().optional(),
        verity_volumes: z.array(VerityVolumeSchema).nullable().optional(),
        // Phala Cloud admins only. Everyone else selects init scripts with init_scripts.
        init_script: z.union([z.string(), z.array(z.string())]).optional(),
      })
      // Keep compose_file open to newer backend fields. Without passthrough,
      // zod's default strip mode drops every unknown key at parse time and
      // the backend never sees fields that the UI / SDK consumer set.
      .passthrough()
      .superRefine((data, ctx) => {
        validateComposePayloadSize(data.docker_compose_file, data.pre_launch_script, ctx);
      })
      .optional(),
    // A whole app-compose JSON file, sent instead of compose_file (not both).
    // Needs the compose_advanced feature flag.
    compose_file_raw: z.string().optional(),
    // Init scripts provided by Phala Cloud to run on every boot, by name. The server
    // validates the names and fixes the order.
    init_scripts: z.array(InitScriptSlugSchema).optional(),
    // Launch token (at least 32 bytes) the guest requires on every boot.
    launch_token: z.string().optional(),
    // Gate the CVM with a generated token (new app) or the app's existing one.
    // A new token is returned once, in the commit response's launch_token.
    generate_launch_token: z.boolean().optional(),
    // Host-side key/value metadata stored by the VMM; needs the cvm_annotations flag.
    annotations: z.record(z.string(), z.string()).optional(),
    guest_agent_gateway_access: z.literal("closed").optional(),
    listed: z.boolean().optional(),
    /** @deprecated Pass the KMS contract slug in `kms` instead. */
    kms_id: z.string().optional(),
    kms: z.string().min(1).optional(), // KMS contract slug (defaults to "phala")
    kms_contract: z.string().optional(), // KMS contract address for on-chain KMS
    kms_contract_id: z.string().optional(),
    key_provider_mode: z.enum(["kms", "local"]).optional(),
    skip_gateway: z.boolean().optional(),
    env_keys: z.array(z.string()).optional(),
    // SSH key hashids to authorize on the new CVM. They must belong to a member
    // of the workspace; the backend resolves them into the guest's
    // `user_config.ssh_authorized_keys`. Omit to authorize all of the caller's
    // own active keys; send an empty list to authorize none.
    ssh_key_ids: z.array(z.string()).optional(),
    // Manual nonce specification (Advanced - PHALA KMS only)
    nonce: z.number().optional(), // User-specified nonce for deterministic app_id generation
    app_id: z.string().optional(), // Expected app_id (must match calculated app_id from nonce)
  })
  .passthrough()
  .superRefine((data, ctx) => {
    for (const key of ["node_id", "teepod_id"]) {
      if (key in data)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `Use node instead of ${key}`,
        });
    }
  })
  .transform((data) => {
    // Smart default: only set instance_type to "tdx.small" when no resource params are specified
    // This allows vcpu/memory (deprecated) to work correctly with backend matching
    if (!data.instance_type && !data.vcpu && !data.memory) {
      return { ...data, instance_type: "tdx.small" };
    }
    return data;
  });

export type ProvisionCvmRequest = z.input<typeof ProvisionCvmRequestSchema> & {
  compose_file?: {
    gateway_enabled?: boolean; // recommended
    tproxy_enabled?: boolean; // deprecated
    [key: string]: unknown;
  };
  nonce?: number; // Manual nonce specification (Advanced - PHALA KMS only)
  app_id?: string; // Expected app_id (must match calculated app_id from nonce)
  kms_contract_id?: string;
  key_provider_mode?: "kms" | "local";
  skip_gateway?: boolean;
};

// Helper functions
function handleGatewayCompatibility(appCompose: ProvisionCvmRequest): ProvisionCvmRequest {
  if (!appCompose.compose_file) {
    return appCompose;
  }

  const composeFile = { ...appCompose.compose_file };

  // If both are provided, prefer gateway_enabled
  if (
    typeof composeFile.gateway_enabled === "boolean" &&
    typeof composeFile.tproxy_enabled === "boolean"
  ) {
    delete composeFile.tproxy_enabled;
  }
  // If only tproxy_enabled is provided, convert to gateway_enabled and warn
  else if (
    typeof composeFile.tproxy_enabled === "boolean" &&
    typeof composeFile.gateway_enabled === "undefined"
  ) {
    composeFile.gateway_enabled = composeFile.tproxy_enabled;
    delete composeFile.tproxy_enabled;
    if (typeof window !== "undefined" ? window.console : globalThis.console) {
      console.warn(
        "[phala/cloud] tproxy_enabled is deprecated, please use gateway_enabled instead. See docs for migration.",
      );
    }
  }

  return {
    ...appCompose,
    compose_file: composeFile,
  };
}

const { action: provisionCvm, safeAction: safeProvisionCvm } = defineAction<
  ProvisionCvmRequest,
  typeof ProvisionCvmSchema
>(ProvisionCvmSchema, async (client, appCompose) => {
  const validated = ProvisionCvmRequestSchema.parse(appCompose);
  const body = handleGatewayCompatibility(validated);

  // Same-path two-phase create: prepare POSTs to /cvms and returns a commit token.
  // The legacy POST /cvms/provision endpoint remains available but is deprecated.
  return await client.post("/cvms", body);
});

export { provisionCvm, safeProvisionCvm };
