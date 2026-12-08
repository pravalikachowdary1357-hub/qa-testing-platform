#!/usr/bin/env node
/*
 * TestSphere Phase 0 / Phase 1 verification.
 *
 * Runs against a REAL running API + worker and a throw-away local target
 * server that this script starts itself. It only talks to http://localhost,
 * never changes migrations, never touches production.
 *
 * Prerequisites (all local):
 *   1. API running against a development/scratch database
 *        set ALLOW_PRIVATE_TEST_TARGETS=true   (lets the safe local target be reached)
 *        set TARGET_POLICY_MODE=report         (the default)
 *        set WORKER_SERVICE_TOKEN=<32+ chars>
 *   2. Worker running:  npm run start:worker   (WORKER_GATEWAY_URL=http://localhost:3000)
 *   3. Seeded users (npx prisma db seed or node prisma/seed.cjs)
 *
 * Usage (Command Prompt):
 *   set VERIFY_PASSWORD=<the seed password of the demo accounts>
 *   node scripts/verify-phase01.cjs
 * Optional: API_URL (default http://localhost:3000), VERIFY_ADMIN_EMAIL
 *
 * The password is read from the environment only and is never printed.
 */
const http = require('http');

const API = (process.env.API_URL || 'http://localhost:3000').replace(/\/$/, '');
const PASSWORD = process.env.VERIFY_PASSWORD;
const ADMIN = process.env.VERIFY_ADMIN_EMAIL || 'admin@testsphere.local';
const SYSADMIN = process.env.VERIFY_SYSADMIN_EMAIL || 'admin@testsphere.local';
const TESTER = 'tester@testsphere.local';
const DEVELOPER = 'developer@testsphere.local';

const results = [];
const note = (group, name, ok, detail = '') => {
  results.push({ group, name, ok, detail });
  console.log(`${ok === true ? 'PASS' : ok === false ? 'FAIL' : 'INFO'}  [${group}] ${name}${detail ? ' -- ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (x) => (Array.isArray(x) ? x : (x && (x.items || x.data || x.rows)) || []);

async function call(token, method, path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    return { status: 0, data: null };
  }
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

async function login(email) {
  const r = await call(null, 'POST', '/auth/login', { email, password: PASSWORD });
  return r.status === 200 && r.data && r.data.token ? r.data.token : null;
}

async function waitFor(token, jobId, pred, timeoutMs, stepMs = 1000) {
  const end = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < end) {
    const r = await call(token, 'GET', `/executions/${jobId}`);
    last = r.data && (r.data.job || r.data);
    if (last && pred(last)) return last;
    await sleep(stepMs);
  }
  return last && pred(last) ? last : { timedOut: true, last };
}

const TERMINAL = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT'];

function startTarget() {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/slow')) {
      const t = setTimeout(() => { res.writeHead(200); res.end('slow done'); }, 25000);
      req.on('close', () => clearTimeout(t));
      return;
    }
    if (req.url.startsWith('/page2')) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><head><title>Second Page</title></head><body><h1>Second</h1><a href="/page">back</a></body></html>');
      return;
    }
    if (req.url.startsWith('/page')) {
      const port = req.socket.localPort;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><head><title>Verify Page</title></head><body><h1>Hello from the verify page</h1>'
        + '<a href="/page2">next</a> <a href="/logout">logout</a> <a href="/files/report.pdf">report</a>'
        + `<a href="http://localhost:${port}/otherhost">other host</a></body></html>`);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  return new Promise((resolve) => {
    // Dual-stack first so both 127.0.0.1 and localhost reach it; IPv4 only if IPv6 is unavailable.
    server.once('error', () => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
    server.listen(0, '::', () => resolve({ server, port: server.address().port }));
  });
}

(async () => {
  if (!PASSWORD) {
    console.error('Set VERIFY_PASSWORD first (the seed password of the demo accounts).');
    process.exit(2);
  }
  const { server, port } = await startTarget();
  const base = `http://127.0.0.1:${port}`;
  const unregistered = `http://localhost:${port}`;
  const stamp = Date.now();
  console.log(`Safe local target on port ${port}. API = ${API}\n`);

  // ---- 0. API reachable + login ---------------------------------------------------------------
  const probe = await call(null, 'POST', '/auth/login', { email: ADMIN, password: PASSWORD });
  const admin = probe.status === 200 && probe.data && probe.data.token ? probe.data.token : null;
  const why = probe.status === 0 ? 'API not reachable at ' + API + ' (is the API window still running?)'
    : probe.status === 401 ? 'HTTP 401: wrong email or password (check VERIFY_PASSWORD and VERIFY_ADMIN_EMAIL, and that the DB was seeded)'
    : probe.status === 429 ? 'HTTP 429: rate limited, wait a minute and run again'
    : `HTTP ${probe.status} ${JSON.stringify(probe.data).slice(0, 160)}`;
  note('setup', 'API reachable and admin login works', !!admin, admin ? '' : why);
  if (!admin) return finish(server);

  // ---- 1. Policy mode ---------------------------------------------------------------------------
  const pol = await call(admin, 'GET', '/targets/policy');
  const mode = pol.data && (pol.data.mode || (pol.data.policy && pol.data.policy.mode));
  note('policy', 'Target policy is in report mode', mode === 'report', `mode=${mode}`);

  // ---- 2. Register + verify safe target ---------------------------------------------------------
  const created = await call(admin, 'POST', '/targets', { name: `verify-${stamp}`, host: '127.0.0.1', verificationMethod: 'ATTESTATION', notes: 'verify-phase01 local safe target' });
  let targetId = created.data && created.data.id;
  let reused = false;
  if (created.status === 409) {
    // A previous run left this target behind: reuse it (reinstate if it was suspended).
    const existing = list((await call(admin, 'GET', '/targets')).data).find((t) => t.host === '127.0.0.1');
    if (existing) {
      targetId = existing.id;
      reused = true;
      if (existing.suspendedAt || existing.status === 'SUSPENDED') await call(admin, 'POST', `/targets/${targetId}/reinstate`);
    }
  }
  note('targets', 'Create test target', created.status === 201 || reused, reused ? 'reused target from an earlier run' : `HTTP ${created.status}`);
  if (targetId) {
    const v = await call(admin, 'POST', `/targets/${targetId}/verify`, { attestationNote: 'Local verification target started by verify-phase01.cjs' });
    note('targets', 'Verify target (attestation, needs targets:manage)', v.status === 201 || v.status === 200, `HTTP ${v.status} status=${v.data && v.data.status}`);
  }

  // ---- 3. Product + API test requests -----------------------------------------------------------
  const prod = list((await call(admin, 'GET', '/products')).data)[0];
  note('setup', 'A product exists to attach tests to', !!prod, prod ? prod.name : 'create a product first');
  if (!prod) return finish(server);
  const mk = async (name, url, extra = {}) => {
    const r = await call(admin, 'POST', '/api-testing', { productId: prod.id, name: `${name}-${stamp}`, method: 'GET', url, expectedStatus: 200, ...extra });
    return r.data && r.data.id;
  };
  const okReq = await mk('verify-ok', `${base}/ok`);
  const slowReq = await mk('verify-slow', `${base}/slow`, { assertions: undefined });
  const badReq = await mk('verify-fail', `${base}/ok`, { expectedStatus: 418 });
  note('setup', 'Created three API test requests', !!(okReq && slowReq && badReq));

  // ---- 4. Full real worker job: claim, run, logs, evidence --------------------------------------
  const key = `verify-${stamp}`;
  const q1 = await call(admin, 'POST', '/executions/api-tests', { apiRequestId: okReq, idempotencyKey: key });
  note('queue', 'Job queued', q1.status === 201 || q1.status === 200, `HTTP ${q1.status}`);
  const jobId = q1.data && (q1.data.id || (q1.data.job && q1.data.job.id));
  const q2 = await call(admin, 'POST', '/executions/api-tests', { apiRequestId: okReq, idempotencyKey: key });
  note('queue', 'Idempotency key returns the same job', (q2.data && (q2.data.id || (q2.data.job && q2.data.job.id))) === jobId);
  const first = await waitFor(admin, jobId, (j) => j.status !== 'QUEUED', 20000);
  note('queue', 'Worker claimed the job (left QUEUED within 20 s)', !first.timedOut, first.timedOut ? 'worker not running or token mismatch' : `status=${first.status} attempts=${first.attempts}`);
  const done = await waitFor(admin, jobId, (j) => TERMINAL.includes(j.status), 40000);
  note('queue', 'Job finished SUCCEEDED', done.status === 'SUCCEEDED', `status=${done.status}`);
  note('queue', 'Heartbeat/lease recorded', !!(done.heartbeatAt || done.startedAt), `heartbeatAt=${done.heartbeatAt || 'none'}`);
  const logs = list((await call(admin, 'GET', `/executions/${jobId}/logs`)).data);
  note('logs', 'Job has log lines', logs.length > 0, `${logs.length} lines`);
  const ev = list((await call(admin, 'GET', `/executions/${jobId}/evidence`)).data);
  note('evidence', 'Job has stored evidence', ev.length > 0, `${ev.length} items`);
  if (ev[0]) {
    const dl = await fetch(`${API}/executions/evidence/${ev[0].id}/download`, { headers: { Authorization: `Bearer ${admin}` } });
    const body = await dl.text();
    note('evidence', 'Evidence downloads with safe headers', dl.status === 200 && dl.headers.get('x-content-type-options') === 'nosniff', `HTTP ${dl.status}, ${body.length} bytes`);
  }

  // ---- 5. Failing job + retry -------------------------------------------------------------------
  const qf = await call(admin, 'POST', '/executions/api-tests', { apiRequestId: badReq });
  const failId = qf.data && (qf.data.id || (qf.data.job && qf.data.job.id));
  const failed = await waitFor(admin, failId, (j) => TERMINAL.includes(j.status), 90000);
  note('retry', 'Assertion failure ends FAILED', failed.status === 'FAILED', `status=${failed.status}`);
  const rt = await call(admin, 'POST', `/executions/${failId}/retry`);
  const retryId = (rt.data && (rt.data.id || (rt.data.job && rt.data.job.id))) || failId;
  note('retry', 'Retry accepted', rt.status === 201 || rt.status === 200, `HTTP ${rt.status}`);
  const retried = await waitFor(admin, retryId, (j) => TERMINAL.includes(j.status) && (retryId !== failId || j.attempts > (failed.attempts || 0)), 90000);
  note('retry', 'Retried job ran again and reached a final status', !retried.timedOut, `status=${retried.status} attempts=${retried.attempts}`);

  // ---- 6. Cancel a running job + heartbeat renewal ----------------------------------------------
  const qs = await call(admin, 'POST', '/executions/api-tests', { apiRequestId: slowReq });
  const slowId = qs.data && (qs.data.id || (qs.data.job && qs.data.job.id));
  const running = await waitFor(admin, slowId, (j) => j.status === 'RUNNING', 20000);
  note('cancel', 'Slow job is RUNNING on the worker', running.status === 'RUNNING', `status=${running.status}`);
  if (running.status === 'RUNNING') {
    const hb1 = running.heartbeatAt;
    await sleep(12000);
    const again = (await call(admin, 'GET', `/executions/${slowId}`)).data;
    const j = again && (again.job || again);
    note('queue', 'Heartbeat advances while running', !!(j && j.heartbeatAt && j.heartbeatAt !== hb1), `${hb1} -> ${j && j.heartbeatAt}`);
    const c = await call(admin, 'POST', `/executions/${slowId}/cancel`);
    note('cancel', 'Cancel accepted', c.status === 201 || c.status === 200, `HTTP ${c.status}`);
    const cancelled = await waitFor(admin, slowId, (x) => TERMINAL.includes(x.status), 40000);
    note('cancel', 'Job ends CANCELLED', cancelled.status === 'CANCELLED', `status=${cancelled.status}`);
  }

  // ---- 7. Policy in report mode: API test + load test against an UNREGISTERED host --------------
  const unregReq = await call(admin, 'POST', '/api-testing', { productId: prod.id, name: `verify-unreg-${stamp}`, method: 'GET', url: `${unregistered}/ok`, expectedStatus: 200 });
  // Test Manager authors but does not execute API/load tests (RACI); the Tester executes them.
  const tester0 = await login(TESTER);
  const sysadmin = await login(SYSADMIN);
  const ex = await call(tester0, 'POST', `/api-testing/${unregReq.data && unregReq.data.id}/execute`);
  note('policy', 'API test to an unregistered host is NOT blocked in report mode', ex.status < 400, `HTTP ${ex.status}${ex.status >= 400 ? ' ' + JSON.stringify(ex.data).slice(0, 140) : ''}`);
  const perf = await call(admin, 'POST', '/performance-tests', { productId: prod.id, name: `verify-load-${stamp}`, targetUrl: `${unregistered}/ok`, method: 'GET', virtualUsers: 1, rampUpSeconds: 0, durationSeconds: 2 });
  const run = perf.data && perf.data.id ? await call(tester0, 'POST', `/performance-tests/${perf.data.id}/run`) : perf;
  note('policy', 'Load test to an unregistered host is NOT blocked in report mode', run.status < 400, `HTTP ${run.status}${run.status >= 400 ? ' ' + JSON.stringify(run.data).slice(0, 140) : ''}`);
  const audit = list((await call(sysadmin, 'GET', '/audit-log?action=target-policy-report')).data);
  const hits = audit.filter((a) => JSON.stringify(a).includes('localhost'));
  note('policy', 'Report mode wrote target-policy-report audit entries for both runs', hits.length >= 2, `${hits.length} entries mentioning the unregistered host`);

  // ---- 8. RBAC ------------------------------------------------------------------------------------
  const tester = await login(TESTER);
  const dev = await login(DEVELOPER);
  if (tester) {
    note('rbac', 'Tester can read targets and executions', (await call(tester, 'GET', '/targets')).status === 200 && (await call(tester, 'GET', '/executions')).status === 200);
    note('rbac', 'Tester cannot suspend a target (needs targets:manage)', targetId ? (await call(tester, 'POST', `/targets/${targetId}/suspend`)).status === 403 : false);
  } else note('rbac', 'Tester login', false, 'demo account missing or password differs');
  if (dev) {
    note('rbac', 'Developer is denied targets and executions', (await call(dev, 'GET', '/targets')).status === 403 && (await call(dev, 'GET', '/executions')).status === 403);
  } else note('rbac', 'Developer login', false, 'demo account missing or password differs');
  note('rbac', 'No token is rejected', (await call(null, 'GET', '/executions')).status === 401);
  const wc = await call(admin, 'POST', '/worker/claim', { workerId: 'x', types: ['API_TEST'] });
  note('rbac', 'Worker gateway rejects a browser session token', [401, 403].includes(wc.status), `HTTP ${wc.status}`);

  // ---- 8b. Credential vault (write-only) ------------------------------------------------------------
  const marker = `verify-secret-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const cc = await call(admin, 'POST', '/credentials', { name: `verify-cred-${Date.now()}`, kind: 'BEARER_TOKEN', value: marker });
  note('vault', 'Create credential', cc.status === 201 || cc.status === 200, `HTTP ${cc.status}${cc.status >= 400 ? ' ' + JSON.stringify(cc.data).slice(0, 160) : ''}`);
  const credId = cc.data && cc.data.id;
  if (credId) {
    const lc = await call(admin, 'GET', '/credentials');
    const row = list(lc.data).find((c) => c.id === credId);
    note('vault', 'Credential is listed with a fingerprint', !!(row && row.fingerprint), row ? `fingerprint=${row.fingerprint}` : 'not listed');
    note('vault', 'Secret is never returned by create or list', !JSON.stringify(cc.data).includes(marker) && !JSON.stringify(lc.data).includes(marker));
    const before = row && row.fingerprint;
    const rot = await call(admin, 'POST', `/credentials/${credId}/rotate`, { value: `${marker}-rotated` });
    note('vault', 'Rotate accepted and fingerprint changes', (rot.status === 201 || rot.status === 200) && !!(rot.data && rot.data.fingerprint) && rot.data.fingerprint !== before, `HTTP ${rot.status}`);
    if (tester) note('vault', 'Tester is denied the vault', (await call(tester, 'GET', '/credentials')).status === 403 && (await call(tester, 'POST', `/credentials/${credId}/rotate`, { value: 'x' })).status === 403);
    if (dev) note('vault', 'Developer is denied the vault', (await call(dev, 'GET', '/credentials')).status === 403);
    const auditAll = await call(sysadmin, 'GET', '/audit-log');
    note('vault', 'Secret never appears in the audit log', auditAll.status === 200 && !JSON.stringify(auditAll.data).includes(marker), `audit HTTP ${auditAll.status}`);
    const del = await call(admin, 'DELETE', `/credentials/${credId}`);
    note('vault', 'Delete accepted', del.status === 204 || del.status === 200, `HTTP ${del.status}`);
    note('vault', 'Deleted credential is gone from the list', !list((await call(admin, 'GET', '/credentials')).data).some((c) => c.id === credId));
  }

  // ---- 8c. Load tests through the queue -------------------------------------------------------------
  if (tester) {
    const mkLoad = async (name, extra = {}) => {
      const r = await call(admin, 'POST', '/performance-tests', { productId: prod.id, name: `${name}-${stamp}`, targetUrl: `${base}/ok`, method: 'GET', virtualUsers: 2, rampUpSeconds: 0, durationSeconds: 3, ...extra });
      return r.data && r.data.id;
    };
    const loadId = await mkLoad('verify-queued-load');
    note('load', 'Created a load test to queue', !!loadId);
    if (loadId) {
      const denied = await call(admin, 'POST', '/executions/load-tests', { performanceTestId: loadId });
      note('load', 'Test Manager cannot queue a load test (needs performance_testing:execute)', denied.status === 403, `HTTP ${denied.status}`);
      if (dev) note('load', 'Developer cannot queue a load test', (await call(dev, 'POST', '/executions/load-tests', { performanceTestId: loadId })).status === 403);
      const q = await call(tester, 'POST', '/executions/load-tests', { performanceTestId: loadId });
      const lj = q.data && (q.data.id || (q.data.job && q.data.job.id));
      note('load', 'Load job queued', (q.status === 201 || q.status === 200) && !!lj, `HTTP ${q.status}${q.status >= 400 ? ' ' + JSON.stringify(q.data).slice(0, 160) : ''}`);
      if (lj) {
        const again = await call(tester, 'POST', '/executions/load-tests', { performanceTestId: loadId });
        note('load', 'A second run of the same test is refused while one is active', again.status === 409, `HTTP ${again.status}`);
        const ldone = await waitFor(tester, lj, (j) => TERMINAL.includes(j.status), 60000);
        const lres = ldone.result || {};
        note('load', 'Load job SUCCEEDED on the worker', ldone.status === 'SUCCEEDED', `status=${ldone.status} ${ldone.errorMessage || ''}`);
        note('load', 'Load job made real requests', lres.status === 'PASSED' && lres.totalRequests > 0, `${lres.totalRequests} requests, avg ${lres.avgResponseTimeMs && Math.round(lres.avgResponseTimeMs)} ms`);
        const llogs = list((await call(tester, 'GET', `/executions/${lj}/logs`)).data);
        note('load', 'Load job log shows the run summary', llogs.some((l) => /requests in/.test(l.message)), `${llogs.length} lines`);
        const lev = list((await call(admin, 'GET', `/executions/${lj}/evidence`)).data);
        note('load', 'Load report is stored as evidence', lev.some((e) => e.fileName === 'load-report.json'), `${lev.length} items`);
        const detail = (await call(admin, 'GET', `/performance-tests/${loadId}`)).data || {};
        const runs = list(detail.runs);
        note('load', 'Result is saved in the performance test history, linked to the job', runs.some((r) => r.executionJobId === lj && r.status === 'PASSED'), `${runs.length} run(s)`);
      }

      const failId = await mkLoad('verify-queued-load-fail', { thresholdThroughputRps: 10000000 });
      const fq = failId && await call(tester, 'POST', '/executions/load-tests', { performanceTestId: failId });
      const fj = fq && fq.data && fq.data.id;
      if (fj) {
        const fdone = await waitFor(tester, fj, (j) => TERMINAL.includes(j.status), 60000);
        note('load', 'A load test that misses its threshold ends FAILED', fdone.status === 'FAILED' && /Thresholds not met/.test(fdone.errorMessage || ''), `status=${fdone.status} ${fdone.errorMessage || ''}`);
      } else note('load', 'A load test that misses its threshold ends FAILED', false, 'could not queue');

      const longId = await mkLoad('verify-queued-load-long', { durationSeconds: 40 });
      const lq = longId && await call(tester, 'POST', '/executions/load-tests', { performanceTestId: longId });
      const lj2 = lq && lq.data && lq.data.id;
      if (lj2) {
        const lrun = await waitFor(tester, lj2, (j) => j.status === 'RUNNING', 20000);
        note('load', 'Long load job is RUNNING on the worker', lrun.status === 'RUNNING', `status=${lrun.status}`);
        await sleep(3000);
        const t0 = Date.now();
        const cc2 = await call(tester, 'POST', `/executions/${lj2}/cancel`);
        note('load', 'Cancel accepted for the running load job', cc2.status === 201 || cc2.status === 200, `HTTP ${cc2.status}`);
        const cdone = await waitFor(tester, lj2, (j) => TERMINAL.includes(j.status), 30000);
        const secs = Math.round((Date.now() - t0) / 1000);
        note('load', 'Running load job stops promptly (well before its 40 s duration) and ends CANCELLED', cdone.status === 'CANCELLED' && secs < 25, `status=${cdone.status} after ${secs} s`);
        await sleep(1500);
        const d2 = (await call(admin, 'GET', `/performance-tests/${longId}`)).data || {};
        note('load', 'The cancelled run keeps its partial metrics as a STOPPED run', list(d2.runs).some((r) => r.executionJobId === lj2 && r.status === 'STOPPED' && r.totalRequests > 0), `${list(d2.runs).length} run(s)`);
      } else note('load', 'Long load job is RUNNING on the worker', false, 'could not queue');
    }
  } else note('load', 'Tester login', false, 'demo account missing or password differs');

  // ---- 8d. Database tests through the queue -----------------------------------------------------------
  if (tester) {
    const mkDb = async (name, extra = {}) => {
      const r = await call(tester, 'POST', '/database-tests', { productId: prod.id, name: `${name}-${stamp}`, connectionKey: 'VERIFYLOCAL', query: 'select 1 as one', assertionType: 'FIRST_VALUE_EQUALS', expectedValue: '1', ...extra });
      return r.data && r.data.id;
    };
    const dbId = await mkDb('verify-queued-db');
    note('database', 'Created a database test to queue', !!dbId);
    if (dbId) {
      if (dev) note('database', 'Developer cannot queue a database test', (await call(dev, 'POST', '/executions/database-tests', { databaseTestId: dbId })).status === 403);
      const dq = await call(tester, 'POST', '/executions/database-tests', { databaseTestId: dbId });
      const dj = dq.data && dq.data.id;
      note('database', 'Database job queued', (dq.status === 201 || dq.status === 200) && !!dj, `HTTP ${dq.status}${dq.status >= 400 ? ' ' + JSON.stringify(dq.data).slice(0, 160) : ''}`);
      if (dj) {
        const ddone = await waitFor(tester, dj, (j) => TERMINAL.includes(j.status), 40000);
        note('database', 'Database job SUCCEEDED on the worker', ddone.status === 'SUCCEEDED', `status=${ddone.status} ${ddone.errorMessage || ''}`);
        const dlogs = list((await call(tester, 'GET', `/executions/${dj}/logs`)).data);
        note('database', 'Job log shows the read-only run and result', dlogs.some((l) => /read-only/.test(l.message)) && dlogs.some((l) => /First value was/.test(l.message)), `${dlogs.length} lines`);
        note('database', 'No connection string appears in the job log or result', !JSON.stringify([dlogs, ddone.result]).includes('postgres'));
        const dev2 = list((await call(admin, 'GET', `/executions/${dj}/evidence`)).data);
        note('database', 'Database report is stored as evidence', dev2.some((e) => e.fileName === 'database-test-report.json'), `${dev2.length} items`);
        const dd = (await call(tester, 'GET', `/database-tests/${dbId}`)).data || {};
        note('database', 'Result is saved in the database test history', list(dd.runs).some((r) => r.status === 'PASSED') && dd.lastRunStatus === 'PASSED', `${list(dd.runs).length} run(s)`);
      }
      const failId = await mkDb('verify-queued-db-fail', { assertionType: 'ROW_COUNT_EQUALS', expectedValue: '5' });
      const fq2 = failId && await call(tester, 'POST', '/executions/database-tests', { databaseTestId: failId });
      const fj2 = fq2 && fq2.data && fq2.data.id;
      if (fj2) {
        const fd = await waitFor(tester, fj2, (j) => TERMINAL.includes(j.status), 40000);
        note('database', 'A database test whose assertion fails ends FAILED', fd.status === 'FAILED' && /Returned 1 row/.test(fd.errorMessage || ''), `status=${fd.status} ${fd.errorMessage || ''}`);
      } else note('database', 'A database test whose assertion fails ends FAILED', false, 'could not queue');
      const noConnId = await mkDb('verify-queued-db-noconn', { connectionKey: 'NOSUCHCONN' });
      const nq = noConnId && await call(tester, 'POST', '/executions/database-tests', { databaseTestId: noConnId });
      const nj = nq && nq.data && nq.data.id;
      if (nj) {
        const nd = await waitFor(tester, nj, (j) => TERMINAL.includes(j.status), 40000);
        note('database', 'A connection the worker does not have ends FAILED with a clear message', nd.status === 'FAILED' && /DB_TEST_NOSUCHCONN_URL/.test(nd.errorMessage || ''), `status=${nd.status} ${nd.errorMessage || ''}`);
      } else note('database', 'A connection the worker does not have ends FAILED with a clear message', false, 'could not queue');
    }
  } else note('database', 'Tester login', false, 'demo account missing or password differs');

  // ---- 8f. Browser check (needs Playwright on this computer; skipped with a note otherwise) -------------------
  let hasPlaywright = false;
  try { require.resolve('playwright'); hasPlaywright = true; } catch { /* not installed */ }
  if (tester) {
    const bq = (token, extra = {}) => call(token, 'POST', '/executions/browser-checks', { productId: prod.id, url: `${base}/page`, ...extra });
    if (dev) note('browser', 'Developer cannot queue a browser check', (await bq(dev)).status === 403);
    note('browser', 'A non-http address is refused', (await bq(tester, { url: 'ftp://x.test/' })).status === 400);
    if (!hasPlaywright) {
      console.log('  [INFO] Playwright is not installed here, so the live browser checks are skipped. To include them: npm install --no-save playwright   then: npx playwright install chromium');
    } else {
      const okq = await bq(tester, { expectedTitleContains: 'Verify Page', expectedText: 'Hello from the verify page' });
      const oj = okq.data && okq.data.id;
      note('browser', 'Browser job queued', (okq.status === 201 || okq.status === 200) && !!oj, `HTTP ${okq.status}${okq.status >= 400 ? ' ' + JSON.stringify(okq.data).slice(0, 160) : ''}`);
      if (oj) {
        const od = await waitFor(tester, oj, (j) => TERMINAL.includes(j.status), 90000);
        note('browser', 'Browser job SUCCEEDED on the worker', od.status === 'SUCCEEDED', `status=${od.status} ${od.errorMessage || ''}`);
        const oev = list((await call(admin, 'GET', `/executions/${oj}/evidence`)).data);
        note('browser', 'Screenshot and report are stored as evidence', oev.some((e) => e.fileName === 'screenshot.png') && oev.some((e) => e.fileName === 'browser-report.json'), `${oev.length} items`);
      }
      const badq = await bq(tester, { expectedTitleContains: 'Not The Title' });
      const bj = badq.data && badq.data.id;
      if (bj) {
        const bd = await waitFor(tester, bj, (j) => TERMINAL.includes(j.status), 90000);
        note('browser', 'A page whose title does not match ends FAILED', bd.status === 'FAILED' && /Title was/.test(bd.errorMessage || ''), `status=${bd.status} ${bd.errorMessage || ''}`);
      } else note('browser', 'A page whose title does not match ends FAILED', false, 'could not queue');
      // Page discovery: same site only, no logins, never logout / files / other hosts.
      const dq = await bq(tester, { discover: true, maxPages: 10 });
      const dj = dq.data && dq.data.id;
      note('browser', 'Page discovery queued', (dq.status === 201 || dq.status === 200) && !!dj, `HTTP ${dq.status}${dq.status >= 400 ? ' ' + JSON.stringify(dq.data).slice(0, 160) : ''}`);
      if (dj) {
        const dd = await waitFor(tester, dj, (j) => TERMINAL.includes(j.status), 120000);
        const found = (dd.result && dd.result.pages) || [];
        const urls = found.map((p) => p.url);
        note('browser', 'Discovery SUCCEEDED and found the linked page', dd.status === 'SUCCEEDED' && urls.some((u) => u.endsWith('/page2')), `status=${dd.status} pages=${urls.length} ${dd.errorMessage || ''}`);
        note('browser', 'Discovery did not open logout, files or other hosts', !urls.some((u) => /logout|\.pdf|otherhost/.test(u)), urls.join(', '));
        const dev3 = list((await call(admin, 'GET', `/executions/${dj}/evidence`)).data);
        note('browser', 'Discovery list is stored as evidence', dev3.some((e) => e.fileName === 'discovered-pages.json'), `${dev3.length} items`);
      }
    }
    note('browser', 'Page discovery refuses a stored login', (await bq(tester, { discover: true, credentialId: '00000000-0000-4000-8000-000000000000' })).status === 400);
  } else note('browser', 'Tester login', false, 'demo account missing or password differs');

  // ---- 8e. Failed run -> Defect Report ---------------------------------------------------------------
  if (tester) {
    const defectsOf = async () => list((await call(tester, 'GET', `/defects?productId=${prod.id}`)).data);
    // Automatic mode is switched on for this verification run (run-verify-all.ps1), so the failed runs above already filed defects.
    const autoTitles = ['API test failed: verify-fail', 'Performance test failed: verify-queued-load-fail', 'Database test failed: verify-queued-db-fail'];
    const all = await defectsOf();
    for (const t of autoTitles) {
      note('defect', `Automatic mode filed a defect for a failed run: "${t}"`, all.some((d) => d.title.startsWith(t) && d.title.includes(String(stamp))), `${all.length} defects in product`);
    }
    const failedJobs = list((await call(tester, 'GET', `/executions?status=FAILED&limit=100`)).data);
    const apiFailed = failedJobs.find((j) => j.type === 'API_TEST' && j.sourceEntityId === badReq);
    if (apiFailed) {
      const first = await call(tester, 'POST', `/executions/${apiFailed.id}/defect`);
      const again = await call(tester, 'POST', `/executions/${apiFailed.id}/defect`);
      const dId = first.data && first.data.defectId;
      note('defect', 'Create defect report on a failed run answers with a defect', (first.status === 201 || first.status === 200) && !!dId, `HTTP ${first.status} created=${first.data && first.data.created}`);
      note('defect', 'A second request does not create a duplicate', again.data && again.data.defectId === dId && again.data.created === false, `created=${again.data && again.data.created}`);
      const d = (await call(tester, 'GET', `/defects/${dId}`)).data || {};
      const text = JSON.stringify([d.description, d.stepsToReproduce, d.actualResult, d.expectedResult]);
      note('defect', 'The defect names the run and keeps secrets out', /Run ID/.test(text) && !/Bearer|secret|authorization/i.test(text), '');
    } else note('defect', 'Create defect report on a failed run answers with a defect', false, 'no failed API job found for the verify request');
    const okJob = list((await call(tester, 'GET', `/executions?status=SUCCEEDED&limit=5`)).data)[0];
    if (okJob) note('defect', 'A succeeded run cannot become a defect report', (await call(tester, 'POST', `/executions/${okJob.id}/defect`)).status === 400);
    if (dev) {
      const anyFailed = failedJobs[0];
      if (anyFailed) note('defect', 'Developer cannot read executions, so cannot create from them', [401, 403].includes((await call(dev, 'POST', `/executions/${anyFailed.id}/defect`)).status));
    }
  } else note('defect', 'Tester login', false, 'demo account missing or password differs');

  // ---- 8f. Workflow 2 queued-run checks in Release readiness and UAT -------------------------------------
  {
    const rels = list((await call(admin, 'GET', `/releases?productId=${prod.id}`)).data);
    let rel = rels[0];
    if (!rel) {
      const mkRel = await call(admin, 'POST', '/releases', { productId: prod.id, name: `verify-release-${stamp}`, version: '0.0.1' });
      rel = mkRel.data && mkRel.data.id ? mkRel.data : null;
    }
    if (rel) {
      const q = (rel.quality) || (await call(admin, 'GET', `/releases/${rel.id}`)).data.quality || {};
      const gates = q.gates || [];
      const byKey = (k) => gates.find((g) => g.key === k);
      note('release', 'Release readiness has the three queued-run checks', ['no_failed_database_tests', 'no_failed_queued_runs', 'no_unfinished_queued_runs'].every((k) => byKey(k)), `${gates.length} gates`);
      note('release', 'A test whose latest queued run failed shows as a warning', byKey('no_failed_queued_runs') && byKey('no_failed_queued_runs').passed === false && byKey('no_failed_queued_runs').impact === 'WARNING', byKey('no_failed_queued_runs') ? byKey('no_failed_queued_runs').detail : 'missing');
      note('release', 'A failing database test shows as a warning', byKey('no_failed_database_tests') && byKey('no_failed_database_tests').passed === false, byKey('no_failed_database_tests') ? byKey('no_failed_database_tests').detail : 'missing');
      note('release', 'The product is not rated READY while those warnings stand', q.readiness && q.readiness !== 'READY', `readiness=${q.readiness}`);
    } else note('release', 'Release readiness has the three queued-run checks', null, 'could not create or read a release with this account');

    const cycles = list((await call(admin, 'GET', `/uat-cycles?productId=${prod.id}`)).data);
    let cyc = cycles[0];
    if (!cyc) {
      const mkCyc = await call(admin, 'POST', '/uat-cycles', { productId: prod.id, name: `verify-uat-${stamp}` });
      cyc = mkCyc.data && mkCyc.data.id ? mkCyc.data : null;
    }
    if (cyc) {
      const detail = (await call(admin, 'GET', `/uat-cycles/${cyc.id}`)).data || {};
      const er = detail.executionReadiness;
      note('uat', 'UAT cycle shows the queued-run heads-up', !!er && er.attention === true && Array.isArray(er.messages) && er.messages.length > 0, er ? er.messages.join(' | ') : 'missing');
    } else note('uat', 'UAT cycle shows the queued-run heads-up', null, 'could not create or read a UAT cycle with this account');
  }

  // ---- 9. Regression sweep of existing modules ------------------------------------------------------
  const sweep = ['products', 'defects', 'releases', 'test-cases', 'test-plans', 'test-executions', 'test-scenarios', 'requirements', 'uat-cycles', 'environments', 'users', 'roles', 'audit-log', 'api-testing', 'performance-tests', 'security-tests', 'database-tests', 'sprints', 'teams', 'business-units', 'builds', 'automations', 'notifications', 'dashboard'];
  const adminOnly = ['users', 'roles', 'audit-log', 'teams', 'business-units'];
  const needsProduct = ['sprints', 'builds'];
  for (const p of sweep) {
    const path = p === 'dashboard' ? '/dashboard/my-work' : needsProduct.includes(p) ? `/${p}?productId=${prod.id}` : `/${p}`;
    const r = await call(adminOnly.includes(p) ? sysadmin : admin, 'GET', path);
    note('regression', `GET /${p}`, r.status < 400 ? true : r.status === 400 || r.status === 404 ? null : false, `HTTP ${r.status}`);
  }

  // ---- cleanup of the target we created -----------------------------------------------------------
  if (targetId) await call(admin, 'POST', `/targets/${targetId}/suspend`);
  finish(server);
})().catch((e) => { console.error('Script error:', e); process.exit(1); });

function finish(server) {
  try { server.closeAllConnections(); } catch {}
  server.close();
  const pass = results.filter((r) => r.ok === true).length;
  const fail = results.filter((r) => r.ok === false);
  const info = results.filter((r) => r.ok === null).length;
  console.log(`\n==== ${pass} passed, ${fail.length} failed, ${info} need a look ====`);
  fail.forEach((f) => console.log(`FAILED: [${f.group}] ${f.name} -- ${f.detail}`));
  process.exitCode = fail.length ? 1 : 0;
  setTimeout(() => process.exit(process.exitCode), 200);
}
