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

// Shared utilities
export { logger, appBus, createCache, splitMessage } from './shared/index.js';
export { validateBody, getTenantId, getDeviceId, parsePagination, handleAction } from './shared/validate.js';
export {
  paginationSchema,
  orderStatusEnum,
  productTypeEnum,
  billingCycleEnum,
  contentTypeEnum,
  createTenantSchema,
  updateTenantSchema,
  updateSettingSchema,
} from './shared/validation.js';

// Database
export { initPool, getPool, closePool, query, queryOne, transaction } from './db/pool.js';
export { runMigrations, runAutoMigrations } from './db/migrate.js';
export * as tenantsRepo from './db/tenants-repo.js';
export * as sessionsRepo from './db/sessions-repo.js';
export * as messagesRepo from './db/messages-repo.js';
export * as settingsRepo from './db/settings-repo.js';

// Queue
export { initRedis, getRedisConnection, parseRedisUrl, closeRedis } from './queue/redis.js';
export { QueueFactory, registerQueue, getQueueFactory, closeAllQueues } from './queue/queue-factory.js';
export { createAIQueue } from './queue/ai-queue.js';
export { configureRateLimiter, checkAndIncrementRateLimit, getRateLimitStatus, acquireTenantSlot, releaseTenantSlot } from './queue/rate-limiter.js';
export { SchedulerFactory } from './queue/scheduler-factory.js';
export { startReminderScheduler, stopReminderScheduler } from './queue/reminder-scheduler.js';
export { AI_QUEUE_NAME } from './queue/types.js';

// Type re-exports from modules
export type { PoolConfig } from './db/pool.js';
export type { RedisConfig } from './queue/redis.js';
export type { QueueFactoryOptions } from './queue/queue-factory.js';
export type { AIQueueConfig } from './queue/ai-queue.js';
export type { SchedulerOptions } from './queue/scheduler-factory.js';
export type { ReminderSchedulerConfig } from './queue/reminder-scheduler.js';
export type { AIJobData, AIJobResult } from './queue/types.js';
export type * from './shared/types.js';
