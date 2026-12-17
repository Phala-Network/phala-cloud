import { z } from "zod";
import { CvmIdObjectSchema, CvmIdSchema, refineCvmId } from "../../types/cvm_id";
import { defineAction } from "../../utils/define-action";

export const IssueCvmSshCertificateRequestSchema = refineCvmId(
  CvmIdObjectSchema.extend({ public_key: z.string() }),
);
export type IssueCvmSshCertificateRequest = z.input<typeof IssueCvmSshCertificateRequestSchema>;

export const CvmSshCertificateResponseSchema = z.object({
  certificate: z.string(),
  expires_at: z.string().datetime({ offset: true }),
  app_id: z.string().regex(/^[0-9a-f]{40}$/),
  principal: z.string().regex(/^[0-9a-f]{40}$/),
  principal_type: z.enum(["app_id", "instance_id"]),
  key_id: z.string(),
});
export type CvmSshCertificateResponse = z.infer<typeof CvmSshCertificateResponseSchema>;

const { action: issueCvmSshCertificate, safeAction: safeIssueCvmSshCertificate } = defineAction<
  IssueCvmSshCertificateRequest,
  typeof CvmSshCertificateResponseSchema
>(CvmSshCertificateResponseSchema, async (client, request) => {
  const parsed = IssueCvmSshCertificateRequestSchema.parse(request);
  const { cvmId } = CvmIdSchema.parse(parsed);
  return await client.post(`/cvms/${cvmId}/ssh-certificates`, { public_key: parsed.public_key });
});

export { issueCvmSshCertificate, safeIssueCvmSshCertificate };
