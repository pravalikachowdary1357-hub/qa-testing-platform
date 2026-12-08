import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readOutboundPolicy, BlockedTargetError } from '../../common/safe-fetch.util';
import { evaluateLoadOutcome, executeLoadTest, type LoadRunSpec } from './load-test.executor';

const privateOk = { ...readOutboundPolicy({} as NodeJS.ProcessEnv), allowPrivate: true };

describe('executeLoadTest', () => {
  let server: http.Server;
  let base: string;
  let hits = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits += 1;
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (path === '/broken') res.writeHead(500).end('x');
      else if (path === '/redirect') res.writeHead(302, { location: 'http://example.org/' }).end();
      else res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  beforeEach(() => { hits = 0; });

  const spec = (path: string, extra: Partial<LoadRunSpec> = {}): LoadRunSpec => ({
    method: 'GET', url: `${base}${path}`, headers: {}, body: null, virtualUsers: 2, rampUpSeconds: 0, durationSeconds: 1,
    iterations: null, thresholdResponseTimeMs: null, thresholdErrorRatePercent: null, thresholdThroughputRps: null, ...extra,
  });

  it('runs real requests and reports metrics', async () => {
    const r = await executeLoadTest(spec('/ok'), { outbound: privateOk });
    expect(r.status).toBe('PASSED');
    expect(r.totalRequests).toBeGreaterThan(5);
    expect(r.totalRequests).toBe(hits);
    expect(r.failedRequests).toBe(0);
    expect(r.p95ResponseTimeMs).not.toBeNull();
    expect(r.throughputRps).toBeGreaterThan(0);
    expect(r.thresholdsPassed).toBeNull();
  });

  it('stops at the iteration cap', async () => {
    const r = await executeLoadTest(spec('/ok', { iterations: 7, durationSeconds: 5 }), { outbound: privateOk });
    expect(r.totalRequests).toBe(7);
  });

  it('fails when every request fails, even with no thresholds', async () => {
    const r = await executeLoadTest(spec('/broken'), { outbound: privateOk });
    expect(r.status).toBe('FAILED');
    expect(r.errorRatePercent).toBe(100);
    expect(r.errorMessage).toMatch(/Every request failed/);
  });

  it('fails when a threshold is not met', async () => {
    const r = await executeLoadTest(spec('/ok', { thresholdThroughputRps: 10_000_000 }), { outbound: privateOk });
    expect(r.status).toBe('FAILED');
    expect(r.thresholdsPassed).toBe(false);
    expect(r.errorMessage).toBe('Thresholds not met.');
  });

  it('stops quickly when cancelled and reports STOPPED with partial metrics', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 400);
    const begun = Date.now();
    const r = await executeLoadTest(spec('/ok', { durationSeconds: 30 }), { outbound: privateOk, signal: controller.signal });
    expect(Date.now() - begun).toBeLessThan(3000);
    expect(r.status).toBe('STOPPED');
    expect(r.stoppedEarly).toBe(true);
    expect(r.totalRequests).toBeGreaterThan(0);
  });

  it('refuses a redirect to another host', async () => {
    const r = await executeLoadTest(spec('/redirect', { iterations: 3 }), { outbound: privateOk });
    expect(r.failedRequests).toBe(r.totalRequests);
    expect(r.status).toBe('FAILED');
  });

  it('fails at once when the target check blocks the host, without sending load', async () => {
    const r = await executeLoadTest(spec('/ok'), {
      outbound: privateOk,
      initialPolicyCheck: () => { throw new BlockedTargetError('Host is not a verified test target'); },
    });
    expect(r.status).toBe('FAILED');
    expect(r.errorMessage).toBe('Host is not a verified test target');
    expect(hits).toBe(0);
  });

  it('reports progress while running', async () => {
    const seen: number[] = [];
    await executeLoadTest(spec('/ok', { durationSeconds: 1 }), { outbound: privateOk, progressMs: 250, onProgress: (p) => seen.push(p.totalRequests) });
    expect(seen.length).toBeGreaterThanOrEqual(2);
  });
});

describe('evaluateLoadOutcome', () => {
  const base = { thresholdResponseTimeMs: null, thresholdErrorRatePercent: null, thresholdThroughputRps: null };
  it('passes with no thresholds when the target answered', () => {
    expect(evaluateLoadOutcome(base, { totalRequests: 10, avgResponseTimeMs: 5, errorRatePercent: 10, throughputRps: 3, stoppedEarly: false }).status).toBe('PASSED');
  });
  it('checks each threshold', () => {
    const r = { totalRequests: 10, avgResponseTimeMs: 50, errorRatePercent: 0, throughputRps: 3, stoppedEarly: false };
    expect(evaluateLoadOutcome({ ...base, thresholdResponseTimeMs: 40 }, r).status).toBe('FAILED');
    expect(evaluateLoadOutcome({ ...base, thresholdResponseTimeMs: 60 }, r).status).toBe('PASSED');
    expect(evaluateLoadOutcome({ ...base, thresholdErrorRatePercent: 0 }, r).thresholdsPassed).toBe(true);
  });
});
