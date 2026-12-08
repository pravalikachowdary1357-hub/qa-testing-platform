import type { NextFunction, Request, Response } from 'express';

// TS-SEC-hardening: baseline response headers and a small rate limiter for
// the endpoints attackers hit first. No new dependency. The limiter is
// per-process memory, so on several API instances the effective limit is
// per instance; it slows brute force, it is not a distributed quota.

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  res.removeHeader('X-Powered-By');
  next();
}

export interface RateLimitRule {
  /** Matches "METHOD path" without the query string. */
  match: (method: string, path: string) => boolean;
  limit: number;
  windowMs: number;
}

export function createRateLimiter(rules: RateLimitRule[], now: () => number = Date.now) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const path = req.path.replace(/\/+$/, '') || '/';
    const index = rules.findIndex((rule) => rule.match(req.method, path));
    if (index === -1) return next();
    const rule = rules[index];
    const key = `${index}:${req.ip ?? 'unknown'}`;
    const t = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + rule.windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > rule.limit) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - t) / 1000))));
      res.status(429).json({ statusCode: 429, message: 'Too many requests. Please wait and try again.' });
      return;
    }
    next();
  };
}

export const DEFAULT_RATE_RULES: RateLimitRule[] = [
  { match: (m, p) => m === 'POST' && p === '/auth/login', limit: 10, windowMs: 60_000 },
  { match: (_m, p) => p.startsWith('/worker/'), limit: 1200, windowMs: 60_000 },
];
