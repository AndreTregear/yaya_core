import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { securityHeaders, type SecurityHeadersOptions } from './middleware/security-headers.js';

/**
 * Configuration for the base Express server factory.
 */
export interface BaseServerConfig {
  /** Server port (used only for logging/reference, not for .listen()) */
  port: number;
  /** Allowed CORS origins. Defaults to localhost:port if empty. */
  corsOrigins?: string[];
  /** Custom health check function. Called on GET /api/v1/health. */
  healthCheck?: () => Promise<Record<string, unknown>>;
  /** Trust proxy setting (default: 1 for single reverse proxy) */
  trustProxy?: number | boolean | string;
  /** JSON body size limit (default: '1mb') */
  jsonLimit?: string;
  /** Security headers options */
  securityHeadersOptions?: SecurityHeadersOptions;
  /** Request logging function (optional) */
  requestLogger?: (method: string, path: string, status: number, latencyMs: number) => void;
}

/**
 * Create a base Express app with common middleware pre-configured:
 * - Security headers (CSP, HSTS, X-Frame-Options, etc.)
 * - CORS
 * - JSON body parsing
 * - Health check endpoint at /api/v1/health
 * - Global error handler
 *
 * Consumers add their own routes on top and call app.listen() themselves.
 *
 * Usage:
 *   const app = createBaseServer({ port: 3000 });
 *   app.use('/api/v1/orders', ordersRouter);
 *   app.listen(3000);
 */
export function createBaseServer(config: BaseServerConfig): Express {
  const app = express();
  app.set('trust proxy', config.trustProxy ?? 1);

  // ── Security headers ──
  app.use(securityHeaders(config.securityHeadersOptions));

  // ── CORS ──
  const allowedOrigins = config.corsOrigins?.length
    ? [...config.corsOrigins]
    : [`http://localhost:${config.port}`];

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no origin (mobile apps, curl, server-to-server)
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
    }),
  );

  // ── Body parsing ──
  app.use(express.json({ limit: config.jsonLimit ?? '1mb' }));

  // ── Request logging ──
  if (config.requestLogger) {
    const logger = config.requestLogger;
    app.use((req: Request, res: Response, next: NextFunction) => {
      const start = Date.now();
      res.on('finish', () => {
        logger(req.method, req.path, res.statusCode, Date.now() - start);
      });
      next();
    });
  }

  // ── Health check ──
  app.get('/api/v1/health', async (_req: Request, res: Response) => {
    try {
      const details = config.healthCheck ? await config.healthCheck() : {};
      res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        ...details,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Health check failed';
      res.status(503).json({
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: message,
      });
    }
  });

  // ── Global error handler (should be last, after consumer adds routes) ──
  // Consumers can call attachErrorHandler(app) after mounting their routes,
  // or we provide it as a separate export.

  return app;
}

/**
 * Attach the global error handler. Call this AFTER mounting all routes.
 */
export function attachErrorHandler(app: Express): void {
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[BaseServer] Unhandled route error:', err.message);
    res.status(500).json({ error: 'Internal server error' });
  });
}
