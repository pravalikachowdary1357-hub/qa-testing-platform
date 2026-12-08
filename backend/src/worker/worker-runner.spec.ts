import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { GatewayClient, readWorkerConfig, redactHeaders, runOne } from './worker-runner';

const TOKEN = 'x'.repeat(40);

describe('worker runner', () => {
  let target: http.Server;
  let gateway: http.Server;
  let targetBase = '';
  let gatewayBase = '';
  let queue: Array<Record<string, unknown>> = [];
  let calls: Array<{ path: string; body: any; auth: string | undefined }> = [];
  let heartbeatReply: { ok: boolean; cancelRequested: boolean } = { ok: true, cancelRequested: false };

  beforeAll(async () => {
    process.env.ALLOW_PRIVATE_TEST_TARGETS = 'true';
    target = http.createServer((req, res) => {
      if (req.url === '/slow') setTimeout(() => res.writeHead(200).end('late'), 5000).unref();
      else res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    targetBase = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;

    gateway = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const path = (req.url ?? '').replace('/worker', '');
        const body = JSON.parse(raw || '{}');
        calls.push({ path, body, auth: req.headers.authorization });
        let reply: unknown = { accepted: true };
        if (path === '/claim') reply = queue.shift() ?? { job: null };
        if (path.endsWith('/heartbeat')) reply = heartbeatReply;
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
      });
    });
    await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
    gatewayBase = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    delete process.env.ALLOW_PRIVATE_TEST_TARGETS;
    target.closeAllConnections();
    await Promise.all([new Promise((r) => target.close(r)), new Promise((r) => gateway.close(r))]);
  });
  beforeEach(() => {
    queue = [];
    calls = [];
    heartbeatReply = { ok: true, cancelRequested: false };
  });

  const config = () => readWorkerConfig({ WORKER_SERVICE_TOKEN: TOKEN, WORKER_GATEWAY_URL: gatewayBase, WORKER_ID: 'w1', WORKER_HEARTBEAT_MS: '500' } as NodeJS.ProcessEnv);
  const job = (path: string, extra: Record<string, unknown> = {}) => ({
    job: { id: 'job-1', type: 'API_TEST', timeoutMs: 10000, attempts: 1, leaseMs: 30000 },
    spec: { method: 'GET', url: `${targetBase}${path}`, headers: { Authorization: 'Bearer secret-value', Accept: 'application/json' }, body: null, expectedStatus: 200, assertions: null },
    policy: { mode: 'off', organizationId: 'org-1', targets: [] },
    ...extra,
  });

  it('refuses to start without a strong token or a gateway URL', () => {
    expect(() => readWorkerConfig({ WORKER_GATEWAY_URL: gatewayBase } as NodeJS.ProcessEnv)).toThrow(/WORKER_SERVICE_TOKEN/);
    expect(() => readWorkerConfig({ WORKER_SERVICE_TOKEN: TOKEN } as NodeJS.ProcessEnv)).toThrow(/WORKER_GATEWAY_URL/);
  });

  it('returns false when the queue is empty', async () => {
    expect(await runOne(config(), new GatewayClient(config()))).toBe(false);
  });

  it('runs a job, uploads redacted evidence and completes it as SUCCEEDED', async () => {
    queue.push(job('/ok'));
    expect(await runOne(config(), new GatewayClient(config()))).toBe(true);
    expect(calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);
    const evidence = calls.find((c) => c.path.endsWith('/evidence'))!;
    const text = Buffer.from(evidence.body.contentBase64, 'base64').toString();
    expect(text).not.toContain('secret-value');
    expect(text).toContain('[redacted]');
    expect(text).toContain('"statusCode": 200');
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body).toMatchObject({ status: 'SUCCEEDED', workerId: 'w1' });
    expect(done.body.result.passed).toBe(true);
  });

  it('completes as FAILED when the request works but the assertions do not pass', async () => {
    const j = job('/ok');
    (j.spec as { expectedStatus: number }).expectedStatus = 418;
    queue.push(j);
    expect(await runOne(config(), new GatewayClient(config()))).toBe(true);
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body).toMatchObject({ status: 'FAILED', errorMessage: 'Assertions failed', retryable: false });
    expect(done.body.result.passed).toBe(false);
  });

  const loadJob = (path: string, spec: Record<string, unknown> = {}) => ({
    job: { id: 'job-load', type: 'LOAD_TEST', timeoutMs: 20000, attempts: 1, leaseMs: 30000 },
    spec: {
      method: 'GET', url: `${targetBase}${path}`, headers: { Authorization: 'Bearer secret-value' }, body: null,
      virtualUsers: 2, rampUpSeconds: 0, durationSeconds: 1, iterations: null,
      thresholdResponseTimeMs: null, thresholdErrorRatePercent: null, thresholdThroughputRps: null, ...spec,
    },
    policy: { mode: 'off', organizationId: 'org-1', targets: [] },
  });

  it('runs a load job, saves a redacted report and completes it as SUCCEEDED', async () => {
    queue.push(loadJob('/ok') as never);
    expect(await runOne(config(), new GatewayClient(config()))).toBe(true);
    const evidence = calls.find((c) => c.path.endsWith('/evidence'))!;
    expect(evidence.body).toMatchObject({ kind: 'REPORT', fileName: 'load-report.json' });
    const text = Buffer.from(evidence.body.contentBase64, 'base64').toString();
    expect(text).not.toContain('secret-value');
    expect(text).toContain('"totalRequests"');
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body).toMatchObject({ status: 'SUCCEEDED', retryable: false });
    expect(done.body.result.status).toBe('PASSED');
    expect(done.body.result.totalRequests).toBeGreaterThan(0);
  });

  it('completes a load job as FAILED when its thresholds are not met', async () => {
    queue.push(loadJob('/ok', { thresholdThroughputRps: 10_000_000 }) as never);
    await runOne(config(), new GatewayClient(config()));
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body).toMatchObject({ status: 'FAILED', errorMessage: 'Thresholds not met.' });
  });

  it('stops a load job quickly when the gateway reports a cancel request', async () => {
    heartbeatReply = { ok: true, cancelRequested: true };
    queue.push(loadJob('/ok', { durationSeconds: 30 }) as never);
    const begun = Date.now();
    await runOne(config(), new GatewayClient(config()));
    expect(Date.now() - begun).toBeLessThan(8000);
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body).toMatchObject({ status: 'FAILED', errorMessage: 'The run was stopped' });
    expect(done.body.result.status).toBe('STOPPED');
  });

  it('stops and completes when the gateway reports a cancel request', async () => {
    queue.push(job('/slow'));
    heartbeatReply = { ok: true, cancelRequested: true };
    const started = Date.now();
    await runOne(config(), new GatewayClient(config()));
    expect(Date.now() - started).toBeLessThan(4000);
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body.status).toBe('FAILED');
    expect(done.body.result.errorMessage).toBe('The run was cancelled');
    expect(done.body.retryable).toBe(false);
  });

  it('enforces target policy inside the worker', async () => {
    queue.push(job('/ok', { policy: { mode: 'enforce', organizationId: 'org-1', targets: [] } }));
    await runOne(config(), new GatewayClient(config()));
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body.status).toBe('FAILED');
    expect(done.body.errorMessage).toMatch(/not a registered test target/);
  });

  const dbJob = (extra: Record<string, unknown> = {}) => ({
    job: { id: 'job-db', type: 'DATABASE_TEST', timeoutMs: 60000, attempts: 1, leaseMs: 30000 },
    spec: { connectionKey: 'nothere', query: 'select 1', assertionType: 'ROW_COUNT_EQUALS', expectedValue: '1', ...extra },
  });

  it('fails a database job clearly when the worker has no such connection, and still saves a report', async () => {
    queue.push(dbJob());
    expect(await runOne(config(), new GatewayClient(config()))).toBe(true);
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body.status).toBe('FAILED');
    expect(done.body.errorMessage).toMatch(/DB_TEST_NOTHERE_URL/);
    expect(done.body.retryable).toBe(false);
    expect(calls.some((c) => c.path.endsWith('/evidence') && c.body.fileName === 'database-test-report.json')).toBe(true);
  });

  it('refuses a database job whose query is not a read-only SELECT, even if the API sent it', async () => {
    process.env.DB_TEST_GUARDED_URL = 'postgresql://u:p@127.0.0.1:1/none';
    try {
      queue.push(dbJob({ connectionKey: 'guarded', query: 'delete from users' }));
      await runOne(config(), new GatewayClient(config()));
      const done = calls.find((c) => c.path.endsWith('/complete'))!;
      expect(done.body.status).toBe('FAILED');
      expect(done.body.errorMessage).toMatch(/SELECT/);
    } finally {
      delete process.env.DB_TEST_GUARDED_URL;
    }
  });

  it('completes a browser job as FAILED with a clear reason and still saves a report', async () => {
    // A non-http address is refused before any browser starts (or, without Playwright, the worker says how to install it).
    queue.push({
      job: { id: 'job-br', type: 'BROWSER_TEST', timeoutMs: 60000, attempts: 1, leaseMs: 30000 },
      spec: { url: 'ftp://nothere.test/', expectedTitleContains: null, expectedText: null, expectedStatus: null, headers: { Authorization: 'Bearer secret-value' } },
      policy: { mode: 'off', organizationId: 'org-1', targets: [] },
    });
    expect(await runOne(config(), new GatewayClient(config()))).toBe(true);
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body.status).toBe('FAILED');
    expect(done.body.errorMessage).toMatch(/http or https|Playwright/);
    expect(done.body.retryable).toBe(false);
    const report = calls.find((c) => c.path.endsWith('/evidence') && c.body.fileName === 'browser-report.json');
    expect(report).toBeDefined();
    expect(Buffer.from(report!.body.contentBase64, 'base64').toString()).not.toContain('secret-value');
  });

  it('completes a discovery job as FAILED with a clear reason and still saves its report', async () => {
    queue.push({
      job: { id: 'job-disc', type: 'BROWSER_TEST', timeoutMs: 120000, attempts: 1, leaseMs: 30000 },
      spec: { url: 'ftp://nothere.test/', headers: {}, mode: 'DISCOVER', maxPages: 5, expectedTitleContains: null, expectedText: null, expectedStatus: null },
      policy: { mode: 'off', organizationId: 'org-1', targets: [] },
    });
    expect(await runOne(config(), new GatewayClient(config()))).toBe(true);
    const done = calls.find((c) => c.path.endsWith('/complete'))!;
    expect(done.body.status).toBe('FAILED');
    expect(done.body.errorMessage).toMatch(/http or https|Playwright/);
    expect(done.body.result.mode).toBe('DISCOVER');
    expect(calls.some((c) => c.path.endsWith('/evidence') && c.body.fileName === 'discovered-pages.json')).toBe(true);
  });

  it('redacts sensitive header names', () => {
    expect(redactHeaders({ 'X-Api-Key': 'k', Accept: 'a', Cookie: 'c' })).toEqual({ 'X-Api-Key': '[redacted]', Accept: 'a', Cookie: '[redacted]' });
  });
});
