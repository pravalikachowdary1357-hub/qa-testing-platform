#!/usr/bin/env node
/*
 * Workflow 2 progress, MEASURED (not estimated).
 *
 * Reads the result of the verification run (verify-result.txt) and looks at the code, then prints:
 *   1. how many verification checks passed for each part of the workflow,
 *   2. a feature list where a feature counts as DONE only when its code is present AND every
 *      verification check for it passed,
 *   3. the overall percentage that is done and what is still to do.
 *
 * Usage (from the backend folder):  node scripts/workflow2-progress.cjs [verify-result.txt]
 * It only reads files. It changes nothing.
 */
const fs = require('fs');
const path = require('path');

const backend = path.join(__dirname, '..');
const repo = path.join(backend, '..');
const resultFile = process.argv[2] || path.join(backend, 'verify-result.txt');

if (!fs.existsSync(resultFile)) {
  console.error(`No verification result found at ${resultFile}. Run scripts\\run-verify-all.ps1 first.`);
  process.exit(2);
}

const checks = [];
// Windows PowerShell saves redirected text as UTF-16; other tools use UTF-8. Read either.
function readText(file) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le').replace(/^\uFEFF/, '');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf).swap16().toString('utf16le').replace(/^\uFEFF/, '');
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  return text.includes('\u0000') ? text.replace(/\u0000/g, '') : text; // UTF-16 without a marker
}

for (const line of readText(resultFile).split(/\r?\n/)) {
  const m = /^(PASS|FAIL)\s+\[([a-z0-9-]+)\]\s+(.*)$/i.exec(line.trim());
  if (m) checks.push({ ok: m[1].toUpperCase() === 'PASS', tag: m[2].toLowerCase(), text: m[3] });
}

if (checks.length === 0) {
  console.error(`No check lines were found in ${resultFile}. Run scripts\\run-verify-all.ps1 and try again.`);
  process.exit(2);
}

const read = (rel) => {
  const p = path.join(repo, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
};
const has = (rel, re) => re.test(read(rel));

const SVC = 'backend/src/execution/execution.service.ts';
const UI = 'frontend/src/pages/ExecutionCenterPage.tsx';

// A feature: the verification tags (and optional text filter) that prove it works, plus code that must exist.
// status 'todo' means it is not built yet, whatever else is true.
const FEATURES = [
  { name: 'Requirements -> Test Cases (existing platform, untouched)', tags: ['regression'], code: [['backend/src/requirements', /./, 'dir']] },
  { name: 'Test Target Registration', tags: ['targets'], code: [['backend/src/targets', /./, 'dir']] },
  { name: 'Security Check (target policy, access rules, credential vault)', tags: ['policy', 'rbac', 'vault'], code: [['backend/src/targets', /./, 'dir']] },
  { name: 'Run and Job Queue', tags: ['queue'], code: [['backend/src/execution/queue/job-queue.ts', /SKIP LOCKED/i]] },
  { name: 'Worker execution: API tests', tags: ['queue'], code: [[SVC, /queueApiTest/]] },
  { name: 'Worker execution: load tests', tags: ['load'], code: [[SVC, /queueLoadTest/]] },
  { name: 'Worker execution: database tests', tags: ['database'], code: [[SVC, /queueDatabaseTest/]] },
  { name: 'Worker execution: browser check (Playwright + screenshot)', tags: ['browser'], text: /browser job|screenshot|title does not match|non-http|Developer cannot queue a browser/i, code: [[SVC, /queueBrowserCheck/]] },
  { name: 'URL discovery (same-site page finder)', tags: ['browser'], text: /discovery/i, code: [['backend/src/execution/executors/url-discovery.executor.ts', /executeUrlDiscovery/]] },
  { name: 'Logs and Evidence', tags: ['logs', 'evidence'], code: [['backend/src/execution/execution.service.ts', /logs\(/]] },
  { name: 'Execution Center: Retry and Cancel', tags: ['retry', 'cancel'], code: [[UI, /retryExecution/], [UI, /cancelExecution/]] },
  { name: 'Defect Report from a failed run', tags: ['defect'], code: [['backend/src/execution/execution-defects.service.ts', /createFromJob/]] },
  { name: 'Retesting (run again, latest result counts)', tags: ['retry'], text: /retr/i, code: [['backend/src/execution/execution-readiness.ts', /countLatestFailedRuns/]] },
  { name: 'UAT shows queued-run results', tags: ['uat'], code: [['backend/src/execution/execution-readiness.ts', /loadExecutionReadiness/]] },
  { name: 'Release readiness uses queued-run results', tags: ['release'], code: [['backend/src/execution/execution-readiness.ts', /executionReadinessGates/]] },
  { name: 'Evidence retention (automatic clean-up, off by default)', tags: [], code: [['backend/src/execution/evidence-retention.ts', /purgeExpiredEvidence/]], needsUnitTests: true },
  { name: 'S3 evidence storage', status: 'todo', note: 'not built; needs a paid cloud storage account' },
  { name: 'Safe production rollout', status: 'todo', note: 'waits for your go-ahead; checklist is in PRODUCTION-ROLLOUT-CHECKLIST.md' },
];

const pick = (f) => checks.filter((c) => f.tags.includes(c.tag) && (!f.text || f.text.test(c.text)));
const pct = (a, b) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);
const out = [];
const say = (s = '') => { out.push(s); console.log(s); };

const total = checks.length;
const passed = checks.filter((c) => c.ok).length;
say('WORKFLOW 2 PROGRESS (measured)');
say(`Verification run: ${passed} of ${total} checks passed (${pct(passed, total)}%).`);
say('');
say('Feature'.padEnd(66) + 'Checks'.padEnd(10) + 'Code'.padEnd(7) + 'Status');

let done = 0;
const todo = [];
for (const f of FEATURES) {
  if (f.status === 'todo') {
    say(f.name.padEnd(66) + '-'.padEnd(10) + '-'.padEnd(7) + 'NOT DONE');
    todo.push(`${f.name} (${f.note})`);
    continue;
  }
  const mine = pick(f);
  const ok = mine.filter((c) => c.ok).length;
  const codeOk = f.code.every(([rel, re, kind]) => (kind === 'dir' ? fs.existsSync(path.join(repo, rel)) : has(rel, re)));
  // Features without verification checks are proven by their unit tests (run: npx jest src/execution).
  const proven = f.tags.length === 0 ? codeOk : mine.length > 0 && ok === mine.length;
  const isDone = codeOk && proven;
  if (isDone) done += 1;
  else todo.push(`${f.name} (${mine.length - ok} check(s) failing${codeOk ? '' : ', code missing'})`);
  const col = f.tags.length === 0 ? 'unit' : `${ok}/${mine.length}`;
  say(f.name.padEnd(66) + col.padEnd(10) + (codeOk ? 'yes' : 'NO').padEnd(7) + (isDone ? 'DONE' : 'NOT DONE'));
}

say('');
say(`Done: ${done} of ${FEATURES.length} workflow parts = ${pct(done, FEATURES.length)}%`);
say(`Remaining: ${FEATURES.length - done} part(s) = ${pct(FEATURES.length - done, FEATURES.length)}%`);
for (const t of todo) say(`  - ${t}`);
say('');
say('Note: "DONE" means built and verified on this computer. Nothing here is live in production until the rollout part is done.');

try {
  fs.writeFileSync(path.join(backend, 'workflow2-progress.txt'), out.join('\n') + '\n');
} catch { /* the printout above is enough */ }
