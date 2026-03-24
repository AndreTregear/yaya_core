/**
 * Per-tenant rate limiter and AI concurrency limiter.
 * Uses Redis sorted sets with Lua scripts for atomic operations.
 *
 * Settings source is configurable:
 * - Env vars as default (RATE_LIMIT, RATE_WINDOW_SEC, AI_CONCURRENCY)
 * - Optional DB lookup via settingsLookup function
 */
import { getRedisConnection } from './redis.js';
import { createCache } from '../shared/cache.js';
import { logger } from '../shared/logger.js';

const DEFAULT_RATE_LIMIT = Number(process.env.RATE_LIMIT) || 20;
const DEFAULT_RATE_WINDOW_SEC = Number(process.env.RATE_WINDOW_SEC) || 60;
const DEFAULT_AI_CONCURRENCY = Number(process.env.AI_CONCURRENCY) || 5;
const CONCURRENCY_STALE_MS = 5 * 60 * 1000; // 5 min — auto-cleanup dead entries
const CACHE_TTL_MS = 60_000;

/**
 * Optional settings lookup function for per-tenant configuration from DB.
 * Set via configureRateLimiter() to enable DB-backed per-tenant settings.
 */
let settingsLookup: ((tenantId: string, key: string) => Promise<string | undefined>) | null = null;

/**
 * Configure the rate limiter to use DB-backed settings lookup.
 * Call once at startup if you want per-tenant rate limits from the settings table.
 */
export function configureRateLimiter(lookup: (tenantId: string, key: string) => Promise<string | undefined>): void {
  settingsLookup = lookup;
}

// Per-tenant caches
const rateCaches = new Map<string, () => Promise<{ limit: number; windowSec: number }>>();
const concurrencyCaches = new Map<string, () => Promise<number>>();

function getTenantRateConfig(tenantId: string): Promise<{ limit: number; windowSec: number }> {
  let cached = rateCaches.get(tenantId);
  if (!cached) {
    cached = createCache(async () => {
      if (settingsLookup) {
        const limitStr = await settingsLookup(tenantId, 'rate_limit_per_minute');
        if (limitStr) {
          const limit = parseInt(limitStr, 10);
          return { limit: isNaN(limit) ? DEFAULT_RATE_LIMIT : limit, windowSec: DEFAULT_RATE_WINDOW_SEC };
        }
      }
      return { limit: DEFAULT_RATE_LIMIT, windowSec: DEFAULT_RATE_WINDOW_SEC };
    }, CACHE_TTL_MS);
    rateCaches.set(tenantId, cached);
  }
  return cached();
}

/**
 * Check if a tenant is within their rate limit.
 * Returns true if allowed, false if rate-limited.
 * Atomically increments the counter if allowed.
 */
export async function checkAndIncrementRateLimit(tenantId: string): Promise<boolean> {
  const redis = getRedisConnection();
  const { limit, windowSec } = await getTenantRateConfig(tenantId);

  const key = `ratelimit:${tenantId}`;
  const now = Date.now();
  const windowStart = now - (windowSec * 1000);

  const luaScript = `
    local key = KEYS[1]
    local now = tonumber(ARGV[1])
    local windowStart = tonumber(ARGV[2])
    local limit = tonumber(ARGV[3])
    local windowSec = tonumber(ARGV[4])

    redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
    local count = redis.call('ZCARD', key)

    if count < limit then
      redis.call('ZADD', key, now, now .. '-' .. math.random(1000000))
      redis.call('EXPIRE', key, windowSec + 1)
      return 1
    else
      return 0
    end
  `;

  const result = await redis.eval(luaScript, 1, key, now, windowStart, limit, windowSec);
  if (result === 0) {
    logger.warn({ tenantId, limit, windowSec }, 'Rate limit exceeded');
  }
  return result === 1;
}

/**
 * Get current rate limit usage for monitoring.
 */
export async function getRateLimitStatus(tenantId: string): Promise<{
  current: number;
  limit: number;
  windowSec: number;
}> {
  const redis = getRedisConnection();
  const { limit, windowSec } = await getTenantRateConfig(tenantId);

  const key = `ratelimit:${tenantId}`;
  const windowStart = Date.now() - (windowSec * 1000);

  await redis.zremrangebyscore(key, '-inf', windowStart);
  const current = await redis.zcard(key);

  return { current, limit, windowSec };
}

// ── Per-Tenant AI Concurrency Limiter ──

function getTenantConcurrencyLimit(tenantId: string): Promise<number> {
  let cached = concurrencyCaches.get(tenantId);
  if (!cached) {
    cached = createCache(async () => {
      if (settingsLookup) {
        const limitStr = await settingsLookup(tenantId, 'ai_concurrency');
        if (limitStr) {
          const limit = parseInt(limitStr, 10);
          return isNaN(limit) ? DEFAULT_AI_CONCURRENCY : limit;
        }
      }
      return DEFAULT_AI_CONCURRENCY;
    }, CACHE_TTL_MS);
    concurrencyCaches.set(tenantId, cached);
  }
  return cached();
}

/**
 * Try to acquire a concurrency slot for a tenant.
 * Returns true if a slot is available, false if at capacity.
 * Uses a Redis sorted set with job IDs scored by timestamp.
 */
export async function acquireTenantSlot(tenantId: string, jobId: string): Promise<boolean> {
  const redis = getRedisConnection();
  const limit = await getTenantConcurrencyLimit(tenantId);
  const key = `concurrency:${tenantId}`;
  const now = Date.now();
  const staleThreshold = now - CONCURRENCY_STALE_MS;

  const luaScript = `
    local key = KEYS[1]
    local now = tonumber(ARGV[1])
    local staleThreshold = tonumber(ARGV[2])
    local limit = tonumber(ARGV[3])
    local jobId = ARGV[4]

    redis.call('ZREMRANGEBYSCORE', key, '-inf', staleThreshold)
    local count = redis.call('ZCARD', key)

    if count < limit then
      redis.call('ZADD', key, now, jobId)
      redis.call('EXPIRE', key, 600)
      return 1
    else
      return 0
    end
  `;

  const result = await redis.eval(luaScript, 1, key, now, staleThreshold, limit, jobId);
  return result === 1;
}

/**
 * Release a concurrency slot after job completion (success or failure).
 */
export async function releaseTenantSlot(tenantId: string, jobId: string): Promise<void> {
  try {
    const redis = getRedisConnection();
    await redis.zrem(`concurrency:${tenantId}`, jobId);
  } catch {
    // Best-effort — stale entries will be cleaned up automatically
  }
}
