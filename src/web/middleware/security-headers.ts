import type { Request, Response, NextFunction } from 'express';

/**
 * Security Headers Middleware
 *
 * Applies defense-in-depth HTTP headers to all responses:
 * - HSTS: force HTTPS for 1 year (production only)
 * - CSP: restrict resource loading origins
 * - X-Content-Type-Options: prevent MIME sniffing
 * - X-Frame-Options: prevent clickjacking
 * - X-XSS-Protection: disabled (CSP is the modern replacement)
 * - Referrer-Policy: limit referrer leakage
 * - Permissions-Policy: disable unused browser APIs
 */

export interface SecurityHeadersOptions {
  /** Custom CSP directives to merge/override defaults */
  csp?: Record<string, string>;
  /** Enable HSTS even outside production (default: production only) */
  forceHsts?: boolean;
  /** HSTS max-age in seconds (default: 31536000 = 1 year) */
  hstsMaxAge?: number;
  /** X-Frame-Options value (default: 'DENY') */
  frameOptions?: 'DENY' | 'SAMEORIGIN';
}

const DEFAULT_CSP: Record<string, string> = {
  'default-src': "'self'",
  'script-src': "'self' 'unsafe-inline'",
  'style-src': "'self' 'unsafe-inline' https://fonts.googleapis.com",
  'font-src': "'self' https://fonts.gstatic.com",
  'img-src': "'self' data: blob:",
  'connect-src': "'self'",
  'frame-ancestors': "'none'",
  'base-uri': "'self'",
  'form-action': "'self'",
};

export function securityHeaders(options: SecurityHeadersOptions = {}) {
  const cspDirectives = { ...DEFAULT_CSP, ...options.csp };
  const cspString = Object.entries(cspDirectives)
    .map(([key, value]) => `${key} ${value}`)
    .join('; ');

  return (_req: Request, res: Response, next: NextFunction): void => {
    // Prevent MIME type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Prevent clickjacking
    res.setHeader('X-Frame-Options', options.frameOptions ?? 'DENY');

    // Disable XSS auditor (modern browsers use CSP instead)
    res.setHeader('X-XSS-Protection', '0');

    // Limit referrer information
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    // Disable unused browser APIs
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    // Content Security Policy
    res.setHeader('Content-Security-Policy', cspString);

    // HSTS — only in production (or if forced) and not for localhost
    const enableHsts =
      options.forceHsts ||
      (process.env.NODE_ENV === 'production' &&
        _req.hostname !== 'localhost' &&
        _req.hostname !== '127.0.0.1');

    if (enableHsts) {
      const maxAge = options.hstsMaxAge ?? 31536000;
      res.setHeader('Strict-Transport-Security', `max-age=${maxAge}; includeSubDomains`);
    }

    next();
  };
}
