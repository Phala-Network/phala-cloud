import { defineAction } from "../../utils/define-action";
import {
  type AaQuoteRequest,
  AaQuoteRequestSchema,
  type AaQuoteResponse,
  AaQuoteResponseSchema,
} from "./schemas";

const { action: quoteAaOperation, safeAction: safeQuoteAaOperation } = defineAction<
  AaQuoteRequest,
  typeof AaQuoteResponseSchema,
  AaQuoteResponse
>(AaQuoteResponseSchema, async (client, request) => {
  const validated = AaQuoteRequestSchema.parse(request);
  return await client.post("/aa/quote", validated);
});

export { quoteAaOperation, safeQuoteAaOperation };
