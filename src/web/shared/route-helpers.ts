import type { Request, Response, NextFunction } from 'express';

/**
 * Respond with an entity or 404 if not found.
 */
export function handleEntityResponse<T>(res: Response, entity: T | undefined | null, statusCode = 200): void {
  if (entity == null) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.status(statusCode).json(entity);
}

/**
 * Respond with success or 404 for delete operations.
 */
export function handleDeleteResponse(res: Response, success: boolean): void {
  if (!success) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  res.json({ ok: true });
}

/**
 * Respond with 201 Created and the new entity.
 */
export function handleCreatedResponse<T>(res: Response, entity: T): void {
  res.status(201).json(entity);
}

/**
 * Type for an async request handler.
 */
export type AsyncRequestHandler = (req: Request, res: Response) => Promise<void>;

/**
 * Wrap an async Express handler so thrown errors are passed to next().
 */
export function wrapAsync(fn: AsyncRequestHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch(next);
  };
}

/**
 * Standard JSON error response.
 */
export function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

/**
 * Standard JSON success response with optional data.
 */
export function sendSuccess<T>(res: Response, data?: T, status = 200): void {
  res.status(status).json({ ok: true, ...((data != null ? { data } : {}) as object) });
}
