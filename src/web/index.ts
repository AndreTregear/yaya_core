// Web layer — base server, middleware, and route helpers

export { createBaseServer, attachErrorHandler } from './base-server.js';
export type { BaseServerConfig } from './base-server.js';

export { securityHeaders } from './middleware/security-headers.js';
export type { SecurityHeadersOptions } from './middleware/security-headers.js';

export { createSessionAuth, requireAdmin, requireTenantOwner, requireCustomer } from './middleware/session-auth.js';
export type { SessionUser, SessionResolver } from './middleware/session-auth.js';

export { createTenantAuth, extractApiKey } from './middleware/tenant-auth.js';
export type { TenantAuthConfig } from './middleware/tenant-auth.js';

export {
  handleEntityResponse,
  handleDeleteResponse,
  handleCreatedResponse,
  wrapAsync,
  sendError,
  sendSuccess,
} from './shared/route-helpers.js';
export type { AsyncRequestHandler } from './shared/route-helpers.js';
