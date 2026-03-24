import path from 'node:path';

// ── Helper: require env var (throws if missing and no fallback) ──

export function requireEnv(key: string, fallback?: string): string {
  const value = process.env[key];
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable: ${key}`);
}

/**
 * Read an env var as a number with a default.
 */
export function envNumber(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isNaN(n) ? fallback : n;
}

/**
 * Read an env var as a boolean (true if 'true', '1', 'yes').
 */
export function envBool(key: string, fallback = false): boolean {
  const raw = process.env[key]?.toLowerCase();
  if (raw === undefined) return fallback;
  return ['true', '1', 'yes'].includes(raw);
}

// ── Paths ──

export const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
export const AUTH_DIR = process.env.AUTH_DIR || path.join(DATA_DIR, 'auth');

// ── Server ──

export const WEB_PORT = envNumber('PORT', 3000);

// ── Database ──

export const DATABASE_URL = requireEnv('DATABASE_URL');

// ── Redis ──

export const REDIS_URL = requireEnv('REDIS_URL');

// ── OpenClaw ──

export const OPENCLAW_BIN = process.env.OPENCLAW_BIN || 'openclaw';
export const OPENCLAW_AGENT = process.env.OPENCLAW_AGENT || '';

// ── Queue ──

export const QUEUE_CONCURRENCY = envNumber('QUEUE_CONCURRENCY', 10);
export const QUEUE_MAX_RETRIES = envNumber('QUEUE_MAX_RETRIES', 3);
export const QUEUE_RETRY_DELAY_MS = envNumber('QUEUE_RETRY_DELAY_MS', 5000);
