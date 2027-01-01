export { encryptEnvVars } from "@phala/dstack-sdk/encrypt-env-vars";
export {
  getComposeHash,
  dumpAppCompose,
  preprocessAppCompose,
  sortObject,
  withComposeMethods,
  type AppCompose,
  type AppComposeWithMethods,
  type DockerConfig,
  type KeyProviderKind,
  type SortableValue,
  type SortableObject,
  type SortableArray,
} from "./get_compose_hash";
export {
  buildMrConfigV3Document,
  canonicalizeMrConfigV3Document,
  getMrConfigId,
  getMrConfigIdV1,
  getMrConfigIdV3,
  getSnpHostDataV3,
  verifyMrConfigId,
  MAX_INIT_SCRIPTS,
  type MrConfigIdInput,
  type MrConfigV3Document,
  type MrConfigV3Input,
  type MrConfigVerifyInput,
  type KeyProviderKind as MrConfigKeyProviderKind,
} from "./get_mr_config_id";
export { asHex } from "./as-hex";
export { validateActionParameters, safeValidateActionParameters } from "./validate-parameters";
export {
  isValidHostname,
  convertToHostname,
  generateFallbackHostname,
  generateDefaultCvmName,
} from "./hostname";

export { isCreatedGpuRentalOrder } from "../actions/cvms/commit_cvm_provision";

// Error parsing utilities
export {
  // Error parser
  parseApiError,
  // Error classes
  PhalaCloudError,
  RequestError,
  ValidationError,
  AuthError,
  BusinessError,
  GpuRentalPaymentRequiredError,
  GpuRentalPaymentRequiredSchema,
  type GpuRentalPaymentRequired,
  ServerError,
  UnknownError,
  ResourceError,
  ApprovalRequiredError,
  // Formatting utilities
  formatValidationErrors,
  formatErrorMessage,
  formatStructuredError,
  formatStructuredErrorDetailValue,
  getErrorMessage,
  // Conflict helpers
  isConflictError,
  isAppIdConflictError,
  // Deprecated utilities
  getValidationFields,
  // Types
  type ValidationErrorItem,
  type StructuredErrorDetail,
  type ErrorLink,
  type StructuredErrorResponse,
  ApiErrorSchema,
  type ApiError,
} from "./errors";

// Error code constants
export { ErrorCodes, type ErrorCode } from "./error_codes";

// Network utilities
export {
  // Core network functions
  createNetworkClients,
  extractNetworkClients,
  // Network operations
  checkNetworkStatus,
  checkBalance,
  validateNetworkPrerequisites,
  // Transaction utilities
  waitForTransactionReceipt,
  executeTransaction,
  // Error classes
  NetworkError,
  WalletError,
  TransactionError,
  // Types
  type NetworkConfig,
  type WalletConnection,
  type NetworkClients,
  type BalanceCheckResult,
  type TransactionOptions,
  type TransactionResult,
} from "./network";

// Transaction utilities
export {
  // Transaction tracking
  createTransactionTracker,
  // Batch operations
  executeBatchTransactions,
  // Retry mechanisms
  executeTransactionWithRetry,
  // Gas estimation
  estimateTransactionGas,
  // Types
  type TransactionState,
  type TransactionStatus,
  type TransactionTracker,
  type BatchTransactionOptions,
  type BatchTransactionResult,
  type RetryOptions,
  type GasEstimationOptions,
} from "./transaction";

// Optional convenience functions (not required, but helpful for quick start)
export {
  // Convenience client factories
  createClientsFromPrivateKey,
  createClientsFromBrowser,
  autoCreateClients,
  // Convenience browser operations
  switchToNetwork,
  addNetwork,
} from "./client-factories";

export {
  extractApprovalRequiredInfo,
  isApprovalRequiredError,
  withApprovalRetry,
  type ApprovalRequiredInfo,
  type WithApprovalRetryOptions,
} from "./approval";
