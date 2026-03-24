import { Redis } from 'ioredis';
import { logger } from '../shared/logger.js';

let connection: Redis | null = null;

export interface RedisConfig {
  url: string;
  lazyConnect?: boolean;
}

/**
 * Initialize the Redis connection. Call once at startup.
 * Subsequent calls to getRedisConnection() return the same instance.
 */
export function initRedis(config: RedisConfig): Redis {
  if (connection) return connection;

  connection = new Redis(config.url, {
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck: false,
    lazyConnect: config.lazyConnect ?? false,
  });

  connection.on('error', (err: Error) => {
    logger.error({ err }, 'Redis connection error');
  });
  connection.on('connect', () => {
    logger.info('Redis connected');
  });

  return connection;
}

export function getRedisConnection(): Redis {
  if (!connection) {
    // Auto-init from REDIS_URL env var as fallback
    const url = process.env.REDIS_URL;
    if (!url) throw new Error('Redis not initialized. Call initRedis() or set REDIS_URL env var.');
    return initRedis({ url });
  }
  return connection;
}

/** Parse redis:// URL into BullMQ-compatible connection options */
export function parseRedisUrl(url: string) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parseInt(parsed.port) || 6379,
    password: parsed.password || undefined,
    db: parsed.pathname ? parseInt(parsed.pathname.slice(1)) || 0 : 0,
    maxRetriesPerRequest: null as null,
  };
}

export async function closeRedis(): Promise<void> {
  if (connection) {
    await connection.quit();
    connection = null;
  }
}
