import { z } from "zod";
import { defineAction } from "../../utils/define-action";
import { AppIdSchema } from "./schemas";

export const GetAppDomainGuideRequestSchema = z.object({ appId: AppIdSchema }).strict();

export type GetAppDomainGuideRequest = z.infer<typeof GetAppDomainGuideRequestSchema>;

export const AppDomainGuideSchema = z
  .object({
    /** First gateway suffix in sorted order; kept for older clients. Prefer `gateway_domain_suffixes`. */
    gateway_domain_suffix: z.string(),
    /**
     * Every gateway suffix of the app, sorted. A custom domain may CNAME to
     * `gateway.<suffix>` of any of them. Servers that predate this field
     * omit it; it then defaults to `[gateway_domain_suffix]`.
     */
    gateway_domain_suffixes: z.array(z.string()).min(1).optional(),
    app_id: z.string(),
    /** Whether the app needs a TXT record in addition to the CNAME. */
    txt_required: z.boolean(),
    ingress_configured: z.boolean(),
  })
  .transform((guide) => ({
    ...guide,
    gateway_domain_suffixes: guide.gateway_domain_suffixes ?? [guide.gateway_domain_suffix],
  }));

export type AppDomainGuide = z.infer<typeof AppDomainGuideSchema>;

/**
 * Get the DNS guide for pointing a custom domain at an app
 *
 * The server answers 422 while the app's route cannot be determined yet.
 *
 * @example
 * ```typescript
 * const guide = await getAppDomainGuide(client, { appId })
 * for (const suffix of guide.gateway_domain_suffixes) {
 *   console.log(`CNAME target: gateway.${suffix}`)
 * }
 * ```
 *
 * An app whose instances span several nodes lists several suffixes. The
 * custom domain may CNAME to any one of them, or use the customer's own DNS
 * load balancer whose answers are a subset of those gateways' addresses.
 *
 * ## Safe Version
 *
 * Use `safeGetAppDomainGuide` to get a `SafeResult` instead of an exception.
 */
const { action: getAppDomainGuide, safeAction: safeGetAppDomainGuide } = defineAction<
  GetAppDomainGuideRequest,
  typeof AppDomainGuideSchema
>(AppDomainGuideSchema, async (client, request) => {
  const { appId } = GetAppDomainGuideRequestSchema.parse(request);
  return await client.get(`/apps/${appId}/domains/guide`);
});

export { getAppDomainGuide, safeGetAppDomainGuide };
