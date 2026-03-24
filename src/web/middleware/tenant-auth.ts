import type { Request, Response, NextFunction } from 'express';

/**
 * Tenant-scoped auth middleware — genericized for @yaya/core.
 *
 * Supports two auth strategies:
 * 1. API key (via X-API-Key header or Authorization: Bearer)
 * 2. Session-based (falls back to session resolver)
 *
 * Consumers provide the lookup functions for their specific auth backend.
 */

export interface TenantAuthConfig {
  /** Resolve an API key to a tenant ID. Return null if invalid. */
  resolveApiKey: (apiKey: string) => Promise<string | null>;
  /** Resolve a session to a tenant ID. Return null if no session/tenant. */
  resolveSession?: (req: Request) => Promise<string | null>;
}

/**
 * Extract API key from request headers.
 * Checks X-API-Key header first, then Authorization: Bearer.
 */
export function extractApiKey(req: Request): string | null {
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.length > 0) {
    return xApiKey;
  }

  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7);
  }

  return null;
}

/**
 * Creates a tenant auth middleware that populates req.tenantId.
 *
 * Usage:
 *   const requireTenantAuth = createTenantAuth({
 *     resolveApiKey: async (key) => {
 *       const tenant = await db.getTenantByApiKey(key);
 *       return tenant?.id ?? null;
 *     },
 *     resolveSession: async (req) => {
 *       const session = await auth.api.getSession({ headers: req.headers });
 *       return session?.user?.tenantId ?? null;
 *     },
 *   });
 */
export function createTenantAuth(config: TenantAuthConfig) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Strategy 1: API key
    const apiKey = extractApiKey(req);
    if (apiKey) {
      const tenantId = await config.resolveApiKey(apiKey);
      if (!tenantId) {
        res.status(401).json({ error: 'Invalid API key' });
        return;
      }
      req.tenantId = tenantId;
      return next();
    }

    // Strategy 2: Session
    if (config.resolveSession) {
      try {
        const tenantId = await config.resolveSession(req);
        if (tenantId) {
          req.tenantId = tenantId;
          return next();
        }
      } catch {
        // fall through
      }
    }

    res.status(401).json({
      error: 'Authentication required. Send API key via X-API-Key header or log in.',
    });
  };
}
