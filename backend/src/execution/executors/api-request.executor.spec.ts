import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BlockedTargetError, readOutboundPolicy } from '../../common/safe-fetch.util';
import { executeApiRequest } from './api-request.executor';

const privateOk = { ...readOutboundPolicy({} as NodeJS.ProcessEnv), allowPrivate: true };

describe('executeApiRequest', () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (path === '/json') res.writeHead(200, { 'content-type': 'application/json', 'x-id': '7' }).end('{"data":{"id":42,"name":"widget"}}');
      else if (path === '/slow') setTimeout(() => res.writeHead(200).end('late'), 3000).unref();
      else res.writeHead(500).end('broken');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const spec = (path: string, extra: Record<string, unknown> = {}) => ({
    method: 'GET',
    url: `${base}${path}`,
    headers: {},
    body: null,
    expectedStatus: 200,
    assertions: null,
    ...extra,
  });

  it('passes when the status and the extra checks match', async () => {
    const result = await executeApiRequest(
      spec('/json', {
        assertions: { jsonChecks: [{ path: 'data.id', equals: '42' }], headerChecks: [{ name: 'x-id', contains: '7' }], bodyContains: 'widget' },
      }),
      { outbound: privateOk },
    );
    expect(result).toMatchObject({ statusCode: 200, passed: true, errorMessage: null });
    expect(result.assertionResults?.every((r) => r.passed)).toBe(true);
    expect(result.responseBody).toContain('widget');
    expect(result.responseHeaders?.['x-id']).toBe('7');
  });

  it('fails the test (not the run) when a check does not match', async () => {
    const result = await executeApiRequest(spec('/json', { assertions: { jsonChecks: [{ path: 'data.id', equals: '99' }] } }), { outbound: privateOk });
    expect(result.passed).toBe(false);
    expect(result.statusCode).toBe(200);
    expect(result.assertionResults?.some((r) => !r.passed)).toBe(true);
  });

  it('records an unexpected status', async () => {
    const result = await executeApiRequest(spec('/broken'), { outbound: privateOk });
    expect(result).toMatchObject({ statusCode: 500, passed: false });
  });

  it('records a timeout as the result of the run', async () => {
    const result = await executeApiRequest(spec('/slow'), { outbound: privateOk, timeoutMs: 200 });
    expect(result.statusCode).toBeNull();
    expect(result.errorMessage).toMatch(/timed out/i);
  });

  it('stops when the caller cancels', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const result = await executeApiRequest(spec('/slow'), { outbound: privateOk, signal: controller.signal });
    expect(result.errorMessage).toBe('The run was cancelled');
  });

  it('refuses private targets by default and reports it in the result', async () => {
    const result = await executeApiRequest(spec('/json'));
    expect(result.statusCode).toBeNull();
    expect(result.errorMessage).toMatch(/private or internal/);
  });

  it('applies the target policy check', async () => {
    const result = await executeApiRequest(spec('/json'), {
      outbound: privateOk,
      policyCheck: () => {
        throw new BlockedTargetError('not a verified test target');
      },
    });
    expect(result.errorMessage).toBe('not a verified test target');
  });
});
