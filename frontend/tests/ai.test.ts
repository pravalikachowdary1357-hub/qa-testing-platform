// Run from the frontend folder:  npx tsx tests/ai.test.ts
import assert from 'node:assert/strict';
import {
  EMPTY_DATA,
  defectFormSuggestion,
  assignSuggestion,
  executionProgress,
  flakyTests,
  lateItems,
  passRate,
  releaseReadiness,
  requirementCoverage,
  weakDefectReport,
  similarity,
} from '../src/ai/testAI';
import type { AiData } from '../src/ai/testAI';
import { answer } from '../src/ai/assistantEngine';
import { GUIDE } from '../src/ai/testGuide';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW - n * 864e5).toISOString();

let n = 0;
const execs = (statuses: string[]) =>
  statuses.map((status, i) => ({
    id: `e${n++}`,
    testCaseId: `c${i}`,
    status,
    executedAt: daysAgo(1),
    executedBy: 'Tester',
    testCase: { id: `c${i}`, title: `Case ${i}`, expectedResult: '', testScenario: { id: 's', title: 's', product: { id: 'p1', name: 'Shop' } } },
  })) as unknown as AiData['executions'];

const defect = (over: Record<string, unknown>) =>
  ({
    id: `d${n++}`, productId: 'p1', title: 'x', status: 'NEW', severity: 'MINOR', assignedTo: null,
    updatedAt: daysAgo(0), createdAt: daysAgo(0), stepsToReproduce: 's', expectedResult: 'e', actualResult: 'a', environmentId: 'env',
    product: { id: 'p1', name: 'Shop' }, testCaseId: null, ...over,
  }) as unknown as AiData['defects'][number];

const data = (over: Partial<AiData>): AiData => ({ ...EMPTY_DATA, ...over });

// T1 pass rate: 8 Pass + 2 Fail = 80%
assert.equal(passRate(execs([...Array(8).fill('PASS'), 'FAIL', 'FAIL'])), 80);

// T2 readiness: 1 open Critical gives NOT READY with that reason
{
  const r = releaseReadiness(data({ defects: [defect({ severity: 'CRITICAL', status: 'OPEN' })], executions: execs(Array(10).fill('PASS')) }));
  assert.equal(r.ready, false);
  assert.ok(r.reasons.includes('1 open Critical defect(s)'));
}

// T3 duplicate: similar titles flagged
{
  assert.ok(similarity('Login button fails on submit', 'Login submit button fails') >= 0.7);
  const s = defectFormSuggestion(data({ defects: [defect({ title: 'Login button fails on submit', status: 'OPEN' })] }), {
    productId: 'p1', title: 'Login submit button fails', stepsToReproduce: 's', expectedResult: 'e', actualResult: 'a', environmentId: 'env',
  });
  assert.ok(s && s.headline.startsWith('Possible duplicate'));
}

// T4 weak defect: missing environment is listed
assert.deepEqual(weakDefectReport({ stepsToReproduce: 's', expectedResult: 'e', actualResult: 'a', environmentId: null }), ['environment']);

// T5 late: High defect assigned 4 days ago is late (target 3)
{
  const late = lateItems(data({ defects: [defect({ severity: 'MAJOR', status: 'ASSIGNED', assignedTo: 'Sita', updatedAt: daysAgo(4) })] }), NOW);
  assert.equal(late.length, 1);
  assert.equal(late[0].daysLate, 1);
}

// T6 assign: developer with 1 open beats developer with 5 open
{
  const d = data({
    people: [{ name: 'Busy', role: 'Developer' }, { name: 'Free', role: 'Developer' }],
    defects: [...Array(5).fill(0).map(() => defect({ status: 'IN_PROGRESS', assignedTo: 'Busy' })), defect({ status: 'IN_PROGRESS', assignedTo: 'Free' })],
  });
  assert.equal(assignSuggestion(d, 'p1').apply?.values.assignedTo, 'Free');
}

// T7 flaky: Pass, Fail, Pass in the last 5 runs
{
  const e = ['PASS', 'FAIL', 'PASS'].map((status, i) => ({ ...execs(['PASS'])[0], id: `f${i}`, testCaseId: 'cf', status, executedAt: daysAgo(i) }));
  assert.equal(flakyTests(e).length, 1);
}

// T8 coverage: 9 of 10 requirements covered = 90%
{
  const reqs = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, code: `REQ-${i}`, title: `R${i}` })) as unknown as AiData['requirements'];
  const scen = reqs.map((r) => ({ id: `s-${r.id}`, requirementId: r.id })) as unknown as AiData['scenarios'];
  const cases = scen.slice(0, 9).map((s, i) => ({ id: `c${i}`, testScenarioId: s.id, status: 'APPROVED' })) as unknown as AiData['testCases'];
  assert.equal(requirementCoverage(reqs, scen, cases).percent, 90);
  assert.equal(executionProgress(cases, []), 0);
}

// T9 chat: "how do I log a defect" returns the defects page link
{
  const a = answer('how do I log a defect', EMPTY_DATA);
  assert.equal(a.link, '/defects');
}

// T10 chat: "open critical defects" returns the live count
{
  const a = answer('open critical defects', data({ defects: [defect({ severity: 'CRITICAL', status: 'OPEN' }), defect({ severity: 'CRITICAL', status: 'NEW' })] }));
  assert.match(a.text, /^2 open Critical defects/);
}

// Extra: fallback and every guide entry points at a real-looking path
assert.equal(answer('zzz qqq', EMPTY_DATA).fallback, true);
assert.ok(GUIDE.length >= 20 && GUIDE.every((g) => g.path.startsWith('/')));

// T12 no network: the engine files never call fetch or touch an AI API.
import { readFileSync } from 'node:fs';
for (const f of ['testAI.ts', 'assistantEngine.ts', 'drafts.ts', 'testGuide.ts']) {
  const src = readFileSync(new URL(`../src/ai/${f}`, import.meta.url), 'utf8');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|anthropic/i.test(src), `${f} must not make network calls`);
}

console.log('All AI tests passed.');
