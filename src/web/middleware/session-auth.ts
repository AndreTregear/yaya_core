import type { Request, Response, NextFunction } from 'express';

/**
 * Session-based auth middleware — genericized for @yaya/core.
 *
 * Consumers must provide a session resolver function that extracts
 * the user from the request (e.g., via better-auth, JWT, etc.).
 */

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string | null;
  [key: string]: unknown;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      sessionUser?: SessionUser;
      tenantId?: string;
    }
  }
}

export type SessionResolver = (req: Request) => Promise<SessionUser | null>;

/**
 * Creates a requireSession middleware using the provided session resolver.
 *
 * Usage:
 *   const requireSession = createSessionAuth(async (req) => {
 *     const session = await auth.api.getSession({ headers: req.headers });
 *     if (!session) return null;
 *     return { id: session.user.id, email: session.user.email, ... };
 *   });
 */
export function createSessionAuth(resolver: SessionResolver) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await resolver(req);
      if (!user) {
        res.status(401).json({ error: 'Not authenticated' });
        return;
      }
      req.sessionUser = user;
      if (user.tenantId) {
        req.tenantId = user.tenantId;
      }
      next();
    } catch {
      res.status(401).json({ error: 'Invalid session' });
    }
  };
}

/**
 * Requires the authenticated user to have the 'admin' role.
 * Must be used after a session middleware.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.sessionUser?.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  next();
}

/**
 * Requires the authenticated user to own the tenant specified in route params.
 * Must be used after a session middleware.
 */
export function requireTenantOwner(req: Request, res: Response, next: NextFunction): void {
  if (!req.sessionUser) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  if (!req.sessionUser.tenantId) {
    res.status(403).json({ error: 'No tenant associated with this account' });
    return;
  }
  const paramTenantId = req.params.tenantId;
  if (paramTenantId && paramTenantId !== req.sessionUser.tenantId) {
    res.status(403).json({ error: 'Access denied: you can only access your own tenant' });
    return;
  }
  next();
}

/**
 * Requires the authenticated user to have a tenant association.
 * Must be used after a session middleware.
 */
export function requireCustomer(req: Request, res: Response, next: NextFunction): void {
  if (!req.sessionUser?.tenantId) {
    res.status(403).json({ error: 'Tenant access required' });
    return;
  }
  next();
}
