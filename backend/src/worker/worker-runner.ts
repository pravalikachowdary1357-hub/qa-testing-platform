import { randomUUID } from 'node:crypto';
import { BlockedTargetError, readOutboundPolicy } from '../common/safe-fetch.util';
import { evaluateTargetPolicy, type PolicyTarget, type TargetPolicyMode } from '../targets/target-host.util';
import { executeApiRequest, type ApiRunSpec } from '../execution/executors/api-request.executor';
import { executeLoadTest, type LoadRunSpec } from '../execution/executors/load-test.executor';
import { executeDatabaseTest, type DatabaseRunSpec } from '../execution/executors/database-query.executor';
import { executeBrowserCheck, type BrowserRunSpec } from '../execution/executors/browser-check.executor';
import { executeUrlDiscovery } from '../execution/executors/url-discovery.executor';

// The worker process: no database, no Prisma, no user credentials. It talks to
// the API's /worker gateway with a service token, runs ONE job at a time, and
// keeps the lease alive with heartbeats while it works.

export interface WorkerConfig {
  gatewayUrl: string;
  token: string;
  workerId: string;
  pollMs: number;
  heartbeatMs: number;
  types: string[];
}

interface ClaimResponse {
  job: { id: string; type: string; timeoutMs: number; attempts: number; leaseMs: number } | null;
  spec?: ApiRunSpec | LoadRunSpec | DatabaseRunSpec | BrowserRunSpec;
  policy?: { mode: TargetPolicyMode; organizationId: string | null; targets: Array<Omit<PolicyTarget, 'expiresAt'> & { expiresAt: string | null }> };
}

export function readWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const token = env.WORKER_SERVICE_TOKEN ?? '';
  if (token.length < 32) throw new Error('WORKER_SERVICE_TOKEN must be set (at least 32 characters)');
  const gatewayUrl = (env.WORKER_GATEWAY_URL ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(gatewayUrl)) throw new Error('WORKER_GATEWAY_URL must be the API base URL, e.g. https://api.example.com');
  return {
    gatewayUrl,
    token,
    workerId: env.WORKER_ID ?? `worker-${randomUUID().slice(0, 8)}`,
    pollMs: Math.max(250, Number(env.WORKER_POLL_MS ?? 2000)),
    heartbeatMs: Math.max(500, Number(env.WORKER_HEARTBEAT_MS ?? 10000)),
    types: (env.WORKER_JOB_TYPES ?? 'API_TEST,LOAD_TEST,DATABASE_TEST').split(',').map((t) => t.trim()).filter(Boolean),
  };
}

export class GatewayClient {
  constructor(private readonly config: WorkerConfig) {}

  async call<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const response = await fetch(`${this.config.gatewayUrl}/worker${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.config.token}` },
      body: JSON.stringify({ workerId: this.config.workerId, ...body }),
    });
    if (!response.ok) throw new Error(`Gateway ${path} answered ${response.status}`);
    return (await response.json()) as T;
  }
}

export async function runOne(config: WorkerConfig, client: GatewayClient): Promise<boolean> {
  const claimed = await client.call<ClaimResponse>('/claim', { types: config.types });
  if (!claimed.job || !claimed.spec) return false;
  const { job, policy } = claimed;
  // API and load specs both carry method/url/headers/body; load jobs branch off below.
  const spec = claimed.spec as ApiRunSpec;
  const log = (level: 'INFO' | 'WARN' | 'ERROR', message: string) =>
    client.call(`/jobs/${job.id}/logs`, { level, message }).catch(() => undefined);

  const controller = new AbortController();
  const heartbeat = setInterval(() => {
    client
      .call<{ ok: boolean; cancelRequested: boolean }>(`/jobs/${job.id}/heartbeat`, {})
      .then((r) => {
        // Lost the lease (swept/cancelled) or asked to stop: stop work.
        if (!r.ok || r.cancelRequested) controller.abort();
      })
      .catch(() => undefined);
  }, config.heartbeatMs);
  heartbeat.unref();

  try {
    if (job.type === 'DATABASE_TEST') {
      await runDatabaseJob(client, job.id, claimed.spec as DatabaseRunSpec, controller, log);
      return true;
    }
    if (job.type === 'BROWSER_TEST') {
      const bSpec = claimed.spec as BrowserRunSpec;
      const bTargets: PolicyTarget[] = (policy?.targets ?? []).map((t) => ({ ...t, expiresAt: t.expiresAt ? new Date(t.expiresAt) : null }));
      await runBrowserJob(client, job.id, bSpec, { mode: policy?.mode ?? 'report', organizationId: policy?.organizationId ?? null, targets: bTargets }, controller, log);
      return true;
    }
    await log('INFO', `${spec.method} ${new URL(spec.url).origin}${new URL(spec.url).pathname}`);
    const targets: PolicyTarget[] = (policy?.targets ?? []).map((t) => ({ ...t, expiresAt: t.expiresAt ? new Date(t.expiresAt) : null }));
    if (job.type === 'LOAD_TEST') {
      await runLoadJob(client, job.id, claimed.spec as LoadRunSpec, { mode: policy?.mode ?? 'report', organizationId: policy?.organizationId ?? null, targets }, controller, log);
      return true;
    }
    const result = await executeApiRequest(spec, {
      signal: controller.signal,
      timeoutMs: Math.min(job.timeoutMs, 60000),
      outbound: readOutboundPolicy(),
      policyCheck: async (url) => {
        const decision = evaluateTargetPolicy({
          mode: policy?.mode ?? 'report', organizationId: policy?.organizationId ?? null, urlHost: url.hostname, targets,
        });
        if (decision.wouldBlock && decision.mode === 'report') await log('WARN', `Target policy (report mode) would block ${url.hostname}: ${decision.reason}`);
        if (!decision.allowed) throw new BlockedTargetError(decision.reason ?? 'Host is not a verified test target');
      },
    });

    // Evidence: what was sent and received (secrets in headers are redacted).
    const evidence = {
      request: { method: spec.method, url: spec.url, headers: redactHeaders(spec.headers), body: spec.body },
      response: { statusCode: result.statusCode, headers: result.responseHeaders, body: result.responseBody },
      timing: { responseTimeMs: result.responseTimeMs },
      assertions: result.assertionResults,
      error: result.errorMessage,
    };
    await client
      .call(`/jobs/${job.id}/evidence`, {
        kind: 'REQUEST_RESPONSE', fileName: 'request-response.json', contentType: 'application/json',
        contentBase64: Buffer.from(JSON.stringify(evidence, null, 2)).toString('base64'),
      })
      .catch(() => undefined);

    const transient = result.errorMessage !== null && /timed out|ECONN|ENOTFOUND|EAI_AGAIN|socket|fetch failed/i.test(result.errorMessage);
    await log(result.errorMessage ? 'WARN' : 'INFO', result.errorMessage ?? `HTTP ${result.statusCode} in ${result.responseTimeMs} ms, ${result.passed === null ? 'no assertions set' : result.passed ? 'passed' : 'failed'}`);
    // A job fails when the request errored OR when the test's assertions did not pass.
    const assertionsFailed = !result.errorMessage && result.passed === false;
    const failureMessage = result.errorMessage ?? (assertionsFailed ? 'Assertions failed' : undefined);
    await client.call(`/jobs/${job.id}/complete`, {
      status: failureMessage ? 'FAILED' : 'SUCCEEDED',
      result,
      errorMessage: failureMessage,
      retryable: transient && !controller.signal.aborted,
    });
  } catch (error) {
    await log('ERROR', error instanceof Error ? error.message : 'Unexpected worker error');
    await client
      .call(`/jobs/${job.id}/complete`, { status: 'FAILED', errorMessage: 'Worker error', retryable: true })
      .catch(() => undefined);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

// One database test: the connection string comes from THIS worker's environment,
// the query is re-checked and runs in a READ ONLY transaction.
async function runDatabaseJob(
  client: GatewayClient,
  jobId: string,
  spec: DatabaseRunSpec,
  controller: AbortController,
  log: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => Promise<unknown>,
): Promise<void> {
  await log('INFO', `Database test on connection "${spec.connectionKey}" (read-only)`);
  const result = await executeDatabaseTest(spec, { signal: controller.signal });
  const report = { connectionKey: spec.connectionKey, query: spec.query, assertion: { type: spec.assertionType, expected: spec.expectedValue }, result };
  await client
    .call(`/jobs/${jobId}/evidence`, {
      kind: 'REPORT', fileName: 'database-test-report.json', contentType: 'application/json',
      contentBase64: Buffer.from(JSON.stringify(report, null, 2)).toString('base64'),
    })
    .catch(() => undefined);
  const failed = result.status !== 'PASSED';
  await log(failed ? 'WARN' : 'INFO', `${result.message} (${result.durationMs} ms)`);
  await client.call(`/jobs/${jobId}/complete`, {
    status: failed ? 'FAILED' : 'SUCCEEDED',
    result,
    errorMessage: failed ? result.message.slice(0, 500) : undefined,
    retryable: false,
  });
}

// One browser check: Playwright opens the page, every request is checked (public address, ports, target policy),
// and the screenshot, console messages and a report are saved as evidence.
async function runBrowserJob(
  client: GatewayClient,
  jobId: string,
  spec: BrowserRunSpec,
  policy: PolicyContext,
  controller: AbortController,
  log: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => Promise<unknown>,
): Promise<void> {
  let origin = spec.url;
  try { const u = new URL(spec.url); origin = `${u.origin}${u.pathname}`; } catch { /* the executor reports a bad address */ }
  const policyCheck = async (url: URL) => {
    const decision = evaluateTargetPolicy({ mode: policy.mode, organizationId: policy.organizationId, urlHost: url.hostname, targets: policy.targets });
    if (decision.wouldBlock && decision.mode === 'report') await log('WARN', `Target policy (report mode) would block ${url.hostname}: ${decision.reason}`);
    if (!decision.allowed) throw new BlockedTargetError(decision.reason ?? 'Host is not a verified test target');
  };

  if (spec.mode === 'DISCOVER') {
    await log('INFO', `Page discovery: ${origin} (up to ${spec.maxPages ?? 15} pages, same site only, no logins)`);
    const { result: found } = await executeUrlDiscovery({ url: spec.url, maxPages: spec.maxPages }, { signal: controller.signal, outbound: readOutboundPolicy(), policyCheck });
    await client
      .call(`/jobs/${jobId}/evidence`, { kind: 'REPORT', fileName: 'discovered-pages.json', contentType: 'application/json', contentBase64: Buffer.from(JSON.stringify(found, null, 2)).toString('base64') })
      .catch(() => undefined);
    await log(found.status === 'PASSED' ? 'INFO' : 'WARN',
      `${found.status === 'PASSED' ? 'Found' : 'Stopped after'} ${found.pages.length} page(s)${found.truncated ? ' (page limit reached)' : ''}, ${found.skippedLinks} link(s) skipped, ${found.blockedRequests.length} blocked request(s), ${found.durationMs} ms`);
    await client.call(`/jobs/${jobId}/complete`, {
      status: found.status === 'PASSED' ? 'SUCCEEDED' : 'FAILED',
      result: found,
      errorMessage: found.status === 'PASSED' ? undefined : (found.errorMessage ?? 'Page discovery failed').slice(0, 500),
      retryable: false,
    });
    return;
  }

  await log('INFO', `Browser check: ${origin}`);
  const { result, screenshot } = await executeBrowserCheck(spec, {
    signal: controller.signal,
    outbound: readOutboundPolicy(),
    policyCheck,
  });

  const upload = (kind: string, fileName: string, contentType: string, content: Buffer) =>
    client
      .call(`/jobs/${jobId}/evidence`, { kind, fileName, contentType, contentBase64: content.toString('base64') })
      .catch(() => undefined);
  if (screenshot) await upload('SCREENSHOT', 'screenshot.png', 'image/png', screenshot);
  const consoleText = [...result.consoleMessages, ...result.blockedRequests.map((b) => `[blocked] ${b}`)].join('\n');
  if (consoleText) await upload('LOG', 'console.log', 'text/plain', Buffer.from(consoleText));
  await upload('REPORT', 'browser-report.json', 'application/json', Buffer.from(JSON.stringify({ spec: { ...spec, headers: redactHeaders(spec.headers) }, result }, null, 2)));

  const firstFailure = result.errorMessage ?? result.checks.find((c) => !c.passed)?.detail;
  await log(result.status === 'PASSED' ? 'INFO' : 'WARN',
    `${result.status === 'PASSED' ? 'Passed' : 'Failed'}: ${result.checks.filter((c) => c.passed).length}/${result.checks.length} checks, status ${result.httpStatus ?? '-'}, ${result.blockedRequests.length} blocked request(s), ${result.durationMs} ms`);
  if (result.loadMs != null) await log('INFO', `Page load ${result.loadMs} ms`);
  if (result.security) {
    await log(result.security.missing.length > 0 ? 'WARN' : 'INFO',
      result.security.missing.length > 0 ? `Security headers missing: ${result.security.missing.join(', ')}` : 'All recommended security headers are present');
    for (const note of result.security.notes) await log('WARN', note);
  }
  await client.call(`/jobs/${jobId}/complete`, {
    status: result.status === 'PASSED' ? 'SUCCEEDED' : 'FAILED',
    result,
    errorMessage: result.status === 'PASSED' ? undefined : (firstFailure ?? 'Browser check failed').slice(0, 500),
    retryable: false,
  });
}

type PolicyContext = { mode: TargetPolicyMode; organizationId: string | null; targets: PolicyTarget[] };

// One load test: the target is checked once up front, load runs in this process,
// progress goes to the job log, and a cancel stops the virtual users.
async function runLoadJob(
  client: GatewayClient,
  jobId: string,
  spec: LoadRunSpec,
  policy: PolicyContext,
  controller: AbortController,
  log: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => Promise<unknown>,
): Promise<void> {
  await log('INFO', `Load test: ${spec.virtualUsers} virtual user(s), ${spec.durationSeconds}s${spec.iterations ? `, up to ${spec.iterations} requests` : ''}`);
  const result = await executeLoadTest(spec, {
    signal: controller.signal,
    outbound: readOutboundPolicy(),
    initialPolicyCheck: async (url) => {
      const decision = evaluateTargetPolicy({ mode: policy.mode, organizationId: policy.organizationId, urlHost: url.hostname, targets: policy.targets });
      if (decision.wouldBlock && decision.mode === 'report') await log('WARN', `Target policy (report mode) would block ${url.hostname}: ${decision.reason}`);
      if (!decision.allowed) throw new BlockedTargetError(decision.reason ?? 'Host is not a verified test target');
    },
    onProgress: (p) => {
      void log('INFO', `Progress: ${p.elapsedSeconds}s, ${p.totalRequests} requests (${p.requestsPerSecond}/s), ${p.failedRequests} failed, average ${p.avgResponseTimeMs ?? '-'} ms`);
    },
  });

  const report = {
    request: { method: spec.method, url: spec.url, headers: redactHeaders(spec.headers), body: spec.body },
    load: { virtualUsers: spec.virtualUsers, rampUpSeconds: spec.rampUpSeconds, durationSeconds: spec.durationSeconds, iterations: spec.iterations },
    thresholds: { responseTimeMs: spec.thresholdResponseTimeMs, errorRatePercent: spec.thresholdErrorRatePercent, throughputRps: spec.thresholdThroughputRps },
    metrics: result,
  };
  await client
    .call(`/jobs/${jobId}/evidence`, {
      kind: 'REPORT', fileName: 'load-report.json', contentType: 'application/json',
      contentBase64: Buffer.from(JSON.stringify(report, null, 2)).toString('base64'),
    })
    .catch(() => undefined);

  const failure =
    result.status === 'STOPPED' ? 'The run was stopped'
      : result.status === 'FAILED' ? (result.errorMessage ?? 'Load test failed') : undefined;
  await log(failure ? 'WARN' : 'INFO',
    `${result.totalRequests} requests in ${result.elapsedSeconds.toFixed(1)} s: ${result.failedRequests} failed, average ${result.avgResponseTimeMs === null ? '-' : Math.round(result.avgResponseTimeMs)} ms, p95 ${result.p95ResponseTimeMs ?? '-'} ms, ${result.throughputRps.toFixed(1)} req/s -- ${result.status.toLowerCase()}`);
  await client.call(`/jobs/${jobId}/complete`, {
    status: failure ? 'FAILED' : 'SUCCEEDED',
    result,
    errorMessage: failure,
    retryable: false,
  });
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const sensitive = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token)$/i;
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, sensitive.test(k) || /key|token|secret|password/i.test(k) ? '[redacted]' : v]));
}

export async function runForever(config: WorkerConfig, signal: AbortSignal): Promise<void> {
  const client = new GatewayClient(config);
  // Load Playwright once, up front. The first load reads many files synchronously (slow on a synced or scanned folder),
  // and doing that in the middle of a job could stall the heartbeat long enough to lose the job's lease.
  if (config.types.includes('BROWSER_TEST')) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('playwright');
      console.log('[worker] Playwright loaded; browser checks are available.');
    } catch {
      console.warn('[worker] Playwright is not installed; browser checks will fail with install instructions.');
    }
  }
  while (!signal.aborted) {
    let worked = false;
    try {
      worked = await runOne(config, client);
    } catch (error) {
      // Node's "fetch failed" hides the real reason in error.cause (for example ECONNREFUSED); show it.
      const cause = error instanceof Error && error.cause instanceof Error ? ` (${(error.cause as Error & { code?: string }).code ?? error.cause.message})` : '';
      console.error(`[worker] ${error instanceof Error ? error.message : String(error)}${cause}`);
    }
    // The wait must keep the process alive (no unref), otherwise an idle worker exits.
    // It also ends early on SIGINT/SIGTERM so shutdown is immediate.
    if (!worked) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, config.pollMs);
        const onAbort = () => done();
        function done() {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          resolve();
        }
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
}
