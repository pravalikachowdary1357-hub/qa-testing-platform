import { createRateLimiter, securityHeaders, type RateLimitRule } from './hardening.middleware';

const rules: RateLimitRule[] = [{ match: (m, p) => m === 'POST' && p === '/auth/login', limit: 2, windowMs: 1000 }];
const mkRes = () => {
  const res: any = { headers: {} as Record<string, string>, statusCode: 200, body: null };
  res.setHeader = (k: string, v: string) => (res.headers[k] = v);
  res.removeHeader = () => undefined;
  res.status = (c: number) => ((res.statusCode = c), res);
  res.json = (b: unknown) => ((res.body = b), res);
  return res;
};
const mkReq = (method: string, path: string, ip = '1.1.1.1') => ({ method, path, ip }) as any;

describe('hardening middleware', () => {
  it('sets baseline security headers', () => {
    const res = mkRes();
    const next = jest.fn();
    securityHeaders(mkReq('GET', '/'), res, next);
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.headers['X-Frame-Options']).toBe('DENY');
    expect(next).toHaveBeenCalled();
  });

  it('limits matching routes per client and resets after the window', () => {
    let t = 0;
    const limiter = createRateLimiter(rules, () => t);
    const attempt = (ip = '1.1.1.1', path = '/auth/login') => {
      const res = mkRes();
      const next = jest.fn();
      limiter(mkReq('POST', path, ip), res, next);
      return { status: res.statusCode, passed: next.mock.calls.length === 1, retry: res.headers['Retry-After'] };
    };
    expect(attempt().passed).toBe(true);
    expect(attempt().passed).toBe(true);
    const blocked = attempt();
    expect(blocked).toMatchObject({ status: 429, passed: false });
    expect(Number(blocked.retry)).toBeGreaterThanOrEqual(1);
    expect(attempt('2.2.2.2').passed).toBe(true); // other client unaffected
    expect(attempt('1.1.1.1', '/auth/login/').status).toBe(429); // trailing slash does not evade
    t = 1500;
    expect(attempt().passed).toBe(true);
  });

  it('ignores routes without a rule', () => {
    const limiter = createRateLimiter(rules);
    const next = jest.fn();
    for (let i = 0; i < 20; i++) limiter(mkReq('GET', '/products'), mkRes(), next);
    expect(next).toHaveBeenCalledTimes(20);
  });
});
