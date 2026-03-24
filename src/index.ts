// @yaya/core — main barrel export
// Your Agent, Your Agency

// Shared config
export {
  requireEnv,
  envNumber,
  envBool,
  DATA_DIR,
  AUTH_DIR,
  WEB_PORT,
  DATABASE_URL,
  REDIS_URL,
  OPENCLAW_BIN,
  OPENCLAW_AGENT,
  QUEUE_CONCURRENCY,
  QUEUE_MAX_RETRIES,
  QUEUE_RETRY_DELAY_MS,
} from './config.js';

// Re-export web layer from subpath (also available via @yaya/core/web)
export {
  createBaseServer,
  attachErrorHandler,
  securityHeaders,
  createSessionAuth,
  requireAdmin,
  requireTenantOwner,
  requireCustomer,
  createTenantAuth,
  extractApiKey,
  handleEntityResponse,
  handleDeleteResponse,
  handleCreatedResponse,
  wrapAsync,
  sendError,
  sendSuccess,
} from './web/index.js';

// Type re-exports
export type {
  BaseServerConfig,
  SecurityHeadersOptions,
  SessionUser,
  SessionResolver,
  TenantAuthConfig,
  AsyncRequestHandler,
} from './web/index.js';
