/**
 * In-memory DEK cache with TTL eviction.
 *
 * By default uses a simple in-memory Map. Consumers can inject a custom
 * cache backend (e.g., Redis) via setCacheBackend().
 */

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// ── Cache Backend Interface ──

export interface DEKCacheBackend {
  get(tenantId: string): Promise<Buffer | null>;
  set(tenantId: string, dek: Buffer, ttlMs: number): Promise<void>;
  del(tenantId: string): Promise<void>;
  has(tenantId: string): Promise<boolean>;
}

// ── Default In-Memory Backend ──

interface CacheEntry {
  dek: Buffer;
  expiresAt: number;
}

class InMemoryDEKCache implements DEKCacheBackend {
  private store = new Map<string, CacheEntry>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Periodic cleanup every 5 minutes
    this.cleanupTimer = setInterval(() => this.evictExpired(), 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  async get(tenantId: string): Promise<Buffer | null> {
    const entry = this.store.get(tenantId);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(tenantId);
      return null;
    }
    return entry.dek;
  }

  async set(tenantId: string, dek: Buffer, ttlMs: number): Promise<void> {
    this.store.set(tenantId, {
      dek,
      expiresAt: Date.now() + ttlMs,
    });
  }

  async del(tenantId: string): Promise<void> {
    this.store.delete(tenantId);
  }

  async has(tenantId: string): Promise<boolean> {
    const entry = this.store.get(tenantId);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(tenantId);
      return false;
    }
    return true;
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.store) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }

  destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.store.clear();
  }
}

// ── Singleton ──

let backend: DEKCacheBackend = new InMemoryDEKCache();

/**
 * Replace the default in-memory cache with a custom backend (e.g., Redis).
 */
export function setCacheBackend(newBackend: DEKCacheBackend): void {
  backend = newBackend;
}

/**
 * Cache a DEK for a tenant.
 */
export async function cacheDEK(tenantId: string, dek: Buffer, ttlMs?: number): Promise<void> {
  await backend.set(tenantId, dek, ttlMs ?? DEFAULT_TTL_MS);
}

/**
 * Retrieve a cached DEK.
 * Returns null if expired or not found (tenant must re-authenticate).
 */
export async function getCachedDEK(tenantId: string): Promise<Buffer | null> {
  return backend.get(tenantId);
}

/**
 * Evict a DEK from cache (on logout or session expiry).
 */
export async function evictDEK(tenantId: string): Promise<void> {
  await backend.del(tenantId);
}

/**
 * Check if a DEK is cached (tenant has an active session).
 */
export async function hasCachedDEK(tenantId: string): Promise<boolean> {
  return backend.has(tenantId);
}
