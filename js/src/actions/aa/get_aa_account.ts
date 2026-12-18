import { defineSimpleAction } from "../../utils/define-action";
import { type AaAccount, AaAccountSchema } from "./schemas";

const { action: getAaAccount, safeAction: safeGetAaAccount } = defineSimpleAction<
  typeof AaAccountSchema,
  AaAccount
>(AaAccountSchema, async (client) => {
  return await client.get("/aa/account");
});

export { getAaAccount, safeGetAaAccount };
