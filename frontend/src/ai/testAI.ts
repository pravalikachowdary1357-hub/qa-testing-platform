// Rule-based "AI" for TestSphere: rules, formulas and templates over live data.
// No external AI service, no network calls. Pure functions, so they are easy to test.
//
// Mapping from the spec to TestSphere's real data:
//  - "module"            -> product (defects and test cases hang off a product)
//  - Critical/High/Medium/Low defect severity -> CRITICAL/MAJOR/MINOR/TRIVIAL
//  - statusChangedAt     -> updatedAt (the closest field the API returns)
//  - test run / cycle    -> not modelled; progress is per product
//  - "In Review" case    -> READY (waiting for the Test Manager's approval)
//  - "Ready" case        -> APPROVED but not yet executed
import type { ApiDefect, ApiDefectSeverity } from '../types/defect';
import type { ApiTestCase } from '../types/testCase';
import type { ApiTestExecution } from '../types/testExecution';
import type { ApiTestScenario } from '../types/testScenario';
import type { ApiRequirement } from '../types/requirement';

export interface Person {
  name: string;
  role: string;
}

export interface AiData {
  defects: ApiDefect[];
  testCases: ApiTestCase[];
  executions: ApiTestExecution[];
  scenarios: ApiTestScenario[];
  requirements: ApiRequirement[];
  people: Person[];
}

export const EMPTY_DATA: AiData = {
  defects: [],
  testCases: [],
  executions: [],
  scenarios: [],
  requirements: [],
  people: [],
};

export interface Suggestion {
  tone: 'ok' | 'warn' | 'bad' | 'info';
  headline: string;
  points: string[];
  apply?: { label: string; values: Record<string, string> };
}

export interface Insight {
  tone: 'ok' | 'warn' | 'bad' | 'info';
  text: string;
  path?: string;
}

export const DAY = 864e5;

// Target days (SLA).
export const DEFECT_SLA: Record<ApiDefectSeverity, number> = {
  CRITICAL: 1,
  MAJOR: 3,
  MINOR: 5,
  TRIVIAL: 10,
};
export const SLA = { caseInReview: 2, caseReady: 3, defectNew: 1, defectRetest: 2 } as const;

export const SEVERITY_NAMES: Record<ApiDefectSeverity, string> = {
  CRITICAL: 'Critical',
  MAJOR: 'High',
  MINOR: 'Medium',
  TRIVIAL: 'Low',
};

const CLOSED_DEFECT_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED', 'DUPLICATE', 'CANNOT_REPRODUCE'];
const FIXED_DEFECT_STATUSES = ['FIXED', 'READY_FOR_RETEST', 'RETESTED', 'RESOLVED', 'CLOSED'];

export const isOpenDefect = (d: ApiDefect) => !CLOSED_DEFECT_STATUSES.includes(d.status);

export const daysSince = (iso?: string | null, now: number = Date.now()): number =>
  iso ? Math.floor((now - new Date(iso).getTime()) / DAY) : 0;

const productOf = (e: ApiTestExecution): string => e.testCase?.testScenario?.product?.id ?? '';

// ---------------------------------------------------------------------------
// Data helpers
// ---------------------------------------------------------------------------

// One (latest) execution per test case.
export function latestExecutions(executions: ApiTestExecution[]): ApiTestExecution[] {
  const byCase = new Map<string, ApiTestExecution>();
  for (const e of executions) {
    const prev = byCase.get(e.testCaseId);
    if (!prev || new Date(e.executedAt).getTime() > new Date(prev.executedAt).getTime()) {
      byCase.set(e.testCaseId, e);
    }
  }
  return [...byCase.values()];
}

const nonPendingLatest = (executions: ApiTestExecution[]) =>
  latestExecutions(executions).filter((e) => e.status !== 'PENDING');

export const openBySeverity = (defects: ApiDefect[], severity: ApiDefectSeverity) =>
  defects.filter((d) => isOpenDefect(d) && d.severity === severity).length;

// Defects currently assigned to a person that are still open.
export const defectWorkload = (defects: ApiDefect[], name: string) =>
  defects.filter((d) => d.assignedTo === name && isOpenDefect(d)).length;

// ---------------------------------------------------------------------------
// R1 - R15
// ---------------------------------------------------------------------------

// R1 pass rate (latest result per case, pending ignored).
export function passRate(executions: ApiTestExecution[]): number {
  const done = nonPendingLatest(executions);
  return done.length ? Math.round((done.filter((e) => e.status === 'PASS').length / done.length) * 100) : 0;
}

// R2 execution progress: cases with a result / all active cases.
export function executionProgress(testCases: ApiTestCase[], executions: ApiTestExecution[]): number {
  const active = testCases.filter((c) => c.status !== 'DEPRECATED');
  if (!active.length) return 0;
  const ids = new Set(nonPendingLatest(executions).map((e) => e.testCaseId));
  const executed = active.filter((c) => ids.has(c.id)).length;
  return Math.round((executed / active.length) * 100);
}

// R3 requirement coverage: requirements with at least one test case.
export function requirementCoverage(
  requirements: ApiRequirement[],
  scenarios: ApiTestScenario[],
  testCases: ApiTestCase[],
): { percent: number; uncovered: ApiRequirement[] } {
  const scenarioReq = new Map<string, string | null>();
  scenarios.forEach((s) => scenarioReq.set(s.id, s.requirementId));
  const covered = new Set<string>();
  for (const c of testCases) {
    const req = scenarioReq.get(c.testScenarioId);
    if (req) covered.add(req);
  }
  const uncovered = requirements.filter((r) => !covered.has(r.id));
  const percent = requirements.length
    ? Math.round(((requirements.length - uncovered.length) / requirements.length) * 100)
    : 0;
  return { percent, uncovered };
}

// R4 defect density per product: defects / executed cases.
export function defectDensity(
  defects: ApiDefect[],
  executions: ApiTestExecution[],
): { productId: string; name: string; defects: number; executed: number; density: number }[] {
  const names = new Map<string, string>();
  defects.forEach((d) => names.set(d.productId, d.product?.name ?? d.productId));
  const executedPerProduct = new Map<string, number>();
  nonPendingLatest(executions).forEach((e) => {
    const p = productOf(e);
    executedPerProduct.set(p, (executedPerProduct.get(p) ?? 0) + 1);
  });
  const counts = new Map<string, number>();
  defects.forEach((d) => counts.set(d.productId, (counts.get(d.productId) ?? 0) + 1));
  return [...counts.entries()]
    .map(([productId, n]) => {
      const executed = executedPerProduct.get(productId) ?? 0;
      return {
        productId,
        name: names.get(productId) ?? productId,
        defects: n,
        executed,
        density: executed ? Math.round((n / executed) * 100) / 100 : n,
      };
    })
    .sort((a, b) => b.density - a.density);
}

// R5 reopen rate: reopened / (reopened + closed). The API keeps no reopen counter.
export function reopenRate(defects: ApiDefect[]): number {
  const reopened = defects.filter((d) => d.status === 'REOPENED').length;
  const closed = defects.filter((d) => d.status === 'CLOSED' || d.status === 'RESOLVED').length;
  const total = reopened + closed;
  return total ? Math.round((reopened / total) * 100) : 0;
}

// R6 release readiness.
export interface Readiness {
  ready: boolean;
  reasons: string[];
  pass: number;
  cov: number;
  exec: number;
  crit: number;
  high: number;
}
export function releaseReadiness(data: AiData): Readiness {
  const pass = passRate(data.executions);
  const cov = requirementCoverage(data.requirements, data.scenarios, data.testCases).percent;
  const exec = executionProgress(data.testCases, data.executions);
  const crit = openBySeverity(data.defects, 'CRITICAL');
  const high = openBySeverity(data.defects, 'MAJOR');
  const reasons: string[] = [];
  if (pass < 95) reasons.push(`Pass rate ${pass}% (needs 95%)`);
  if (crit) reasons.push(`${crit} open Critical defect(s)`);
  if (high) reasons.push(`${high} open High defect(s)`);
  if (cov < 90) reasons.push(`Coverage ${cov}% (needs 90%)`);
  if (exec < 100) reasons.push(`Execution ${exec}% complete`);
  return { ready: reasons.length === 0, reasons, pass, cov, exec, crit, high };
}

// R7 flaky: the same case has both Pass and Fail in its last 5 executions.
export function flakyTests(executions: ApiTestExecution[]): { id: string; title: string }[] {
  const byCase = new Map<string, ApiTestExecution[]>();
  executions.forEach((e) => {
    const list = byCase.get(e.testCaseId) ?? [];
    list.push(e);
    byCase.set(e.testCaseId, list);
  });
  const out: { id: string; title: string }[] = [];
  byCase.forEach((list, id) => {
    const last5 = [...list]
      .sort((a, b) => new Date(b.executedAt).getTime() - new Date(a.executedAt).getTime())
      .slice(0, 5);
    const hasPass = last5.some((e) => e.status === 'PASS');
    const hasFail = last5.some((e) => e.status === 'FAIL');
    if (hasPass && hasFail) out.push({ id, title: list[0]?.testCase?.title ?? id });
  });
  return out;
}

// R8 risky modules (products): open defects x 3 + failed executions in the last 14 days.
export function riskyModules(
  defects: ApiDefect[],
  executions: ApiTestExecution[],
  now: number = Date.now(),
): { productId: string; name: string; score: number }[] {
  const score = new Map<string, number>();
  const names = new Map<string, string>();
  defects.forEach((d) => {
    names.set(d.productId, d.product?.name ?? d.productId);
    if (isOpenDefect(d)) score.set(d.productId, (score.get(d.productId) ?? 0) + 3);
  });
  executions.forEach((e) => {
    if (e.status === 'FAIL' && daysSince(e.executedAt, now) <= 14) {
      const p = productOf(e);
      names.set(p, e.testCase?.testScenario?.product?.name ?? p);
      score.set(p, (score.get(p) ?? 0) + 1);
    }
  });
  return [...score.entries()]
    .map(([productId, s]) => ({ productId, name: names.get(productId) ?? productId, score: s }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

// R9 effort estimate in minutes: steps x 2 + 10 setup.
export const effortMinutes = (steps: number): number => steps * 2 + 10;

// R10 duplicate defects.
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
export function similarity(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / (new Set([...A, ...B]).size || 1);
}
export function duplicateDefects(
  defects: ApiDefect[],
  title: string,
  productId: string,
  excludeId?: string,
): { defect: ApiDefect; score: number }[] {
  return defects
    .filter((d) => isOpenDefect(d) && d.productId === productId && d.id !== excludeId)
    .map((d) => ({ defect: d, score: similarity(d.title, title) }))
    .filter((x) => x.score >= 0.7)
    .sort((a, b) => b.score - a.score);
}

// R11 weak defect report: list of missing fields.
export function weakDefectReport(d: {
  stepsToReproduce?: string | null;
  expectedResult?: string | null;
  actualResult?: string | null;
  environmentId?: string | null;
}): string[] {
  const missing: string[] = [];
  if (!d.stepsToReproduce?.trim()) missing.push('steps');
  if (!d.expectedResult?.trim()) missing.push('expected result');
  if (!d.actualResult?.trim()) missing.push('actual result');
  if (!d.environmentId) missing.push('environment');
  return missing;
}

// R12 weak test case: reasons.
export function weakTestCase(
  c: { expectedResult?: string | null; steps?: unknown[] | null; testScenarioId?: string },
  scenarios: ApiTestScenario[],
): string[] {
  const reasons: string[] = [];
  if (!c.expectedResult?.trim()) reasons.push('no expected result');
  if ((c.steps?.length ?? 0) < 2) reasons.push('fewer than 2 steps');
  const scenario = scenarios.find((s) => s.id === c.testScenarioId);
  if (!scenario?.requirementId) reasons.push('no linked requirement');
  return reasons;
}

// R13 late items per owner role.
export interface LateItem {
  kind: 'defect' | 'testCase';
  id: string;
  title: string;
  ownerRole: string;
  stage: string;
  daysLate: number;
  assignee?: string;
  severity?: ApiDefectSeverity;
}
export function lateItems(data: AiData, now: number = Date.now()): LateItem[] {
  const out: LateItem[] = [];
  for (const d of data.defects) {
    const age = daysSince(d.updatedAt, now);
    let target: number | null = null;
    let ownerRole = '';
    let stage = '';
    if (d.status === 'NEW') {
      target = SLA.defectNew;
      ownerRole = 'Test Lead';
      stage = 'New (not assigned)';
    } else if (d.status === 'ASSIGNED' || d.status === 'IN_PROGRESS') {
      target = DEFECT_SLA[d.severity];
      ownerRole = 'Developer';
      stage = d.status === 'ASSIGNED' ? 'Assigned' : 'In Progress';
    } else if (d.status === 'FIXED' || d.status === 'READY_FOR_RETEST') {
      target = SLA.defectRetest;
      ownerRole = 'Tester';
      stage = 'Waiting for retest';
    }
    if (target !== null && age > target) {
      out.push({
        kind: 'defect',
        id: d.id,
        title: d.title,
        ownerRole,
        stage,
        daysLate: age - target,
        assignee: d.assignedTo ?? undefined,
        severity: d.severity,
      });
    }
  }
  const executedIds = new Set(data.executions.filter((e) => e.status !== 'PENDING').map((e) => e.testCaseId));
  for (const c of data.testCases) {
    const age = daysSince(c.updatedAt, now);
    if (c.status === 'READY' && age > SLA.caseInReview) {
      out.push({ kind: 'testCase', id: c.id, title: c.title, ownerRole: 'Test Manager', stage: 'In review', daysLate: age - SLA.caseInReview });
    } else if (c.status === 'APPROVED' && !executedIds.has(c.id) && age > SLA.caseReady) {
      out.push({ kind: 'testCase', id: c.id, title: c.title, ownerRole: 'Tester', stage: 'Ready, not executed', daysLate: age - SLA.caseReady });
    }
  }
  return out.sort((a, b) => b.daysLate - a.daysLate);
}

// R14 best assignee for a defect in a product: fewest open defects; ties go to
// the person who has fixed the most defects in that product.
export function bestAssignee(
  data: AiData,
  productId: string,
  role = 'Developer',
): { name: string; load: number; fixed: number; others: { name: string; load: number }[] } | null {
  const candidates = data.people.filter((p) => p.role === role);
  if (!candidates.length) return null;
  const ranked = candidates
    .map((p) => ({
      name: p.name,
      load: defectWorkload(data.defects, p.name),
      fixed: data.defects.filter(
        (d) => d.assignedTo === p.name && d.productId === productId && FIXED_DEFECT_STATUSES.includes(d.status),
      ).length,
    }))
    .sort((a, b) => a.load - b.load || b.fixed - a.fixed);
  const [best, ...rest] = ranked;
  if (!best) return null;
  return { ...best, others: rest.slice(0, 3).map((p) => ({ name: p.name, load: p.load })) };
}

// R15 blocked chain: blocked cases that have a linked open defect.
export function blockedChain(data: AiData): { defect: ApiDefect; cases: string[] }[] {
  const blocked = latestExecutions(data.executions).filter((e) => e.status === 'BLOCKED');
  const out: { defect: ApiDefect; cases: string[] }[] = [];
  for (const d of data.defects) {
    if (!isOpenDefect(d) || !d.testCaseId) continue;
    const hits = blocked.filter((e) => e.testCaseId === d.testCaseId).map((e) => e.testCase?.title ?? e.testCaseId);
    if (hits.length) out.push({ defect: d, cases: hits });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Suggestions (Part A)
// ---------------------------------------------------------------------------

// Assign a defect: best developer.
export function assignSuggestion(data: AiData, productId: string): Suggestion {
  const best = bestAssignee(data, productId);
  if (!best) return { tone: 'warn', headline: 'No developers found. Add Developer users.', points: [] };
  return {
    tone: 'info',
    headline: `Give to ${best.name} (${best.load} open)`,
    points: [
      `${best.fixed} past fix(es) in this product`,
      ...best.others.map((p) => `${p.name}: ${p.load} open`),
    ],
    apply: { label: 'Use this', values: { assignedTo: best.name } },
  };
}

// Log defect while typing: duplicates and missing fields.
export function defectFormSuggestion(
  data: AiData,
  form: {
    productId: string;
    title: string;
    stepsToReproduce?: string;
    expectedResult?: string;
    actualResult?: string;
    environmentId?: string | null;
  },
  excludeId?: string,
): Suggestion | null {
  const points: string[] = [];
  let tone: Suggestion['tone'] = 'ok';
  let headline = 'Defect report looks complete';
  if (form.title.trim().length > 3) {
    const dupes = duplicateDefects(data.defects, form.title, form.productId, excludeId);
    const top = dupes[0];
    if (top) {
      tone = 'warn';
      headline = `Possible duplicate: "${top.defect.title}" (${Math.round(top.score * 100)}% similar)`;
      points.push(...dupes.slice(0, 3).map((x) => `${x.defect.title} (${Math.round(x.score * 100)}%)`));
    }
  }
  const missing = weakDefectReport(form);
  if (missing.length) {
    if (tone === 'ok') {
      tone = 'info';
      headline = 'Add missing details';
    }
    points.push(`Missing: ${missing.join(', ')}`);
  }
  if (tone === 'ok' && !form.title.trim()) return null;
  return { tone, headline, points };
}

// Defect triage: fix window and who has fixed most in this product.
export function triageSuggestion(data: AiData, defect: ApiDefect): Suggestion {
  const days = DEFECT_SLA[defect.severity];
  const best = bestAssignee(data, defect.productId);
  const sev = SEVERITY_NAMES[defect.severity];
  const points = [`${sev} severity: fix within ${days} day${days === 1 ? '' : 's'}`];
  if (best) points.push(`${best.name} has ${best.load} open and ${best.fixed} past fix(es) here`);
  return {
    tone: defect.severity === 'CRITICAL' ? 'bad' : defect.severity === 'MAJOR' ? 'warn' : 'info',
    headline: `${sev} - fix within ${days} day${days === 1 ? '' : 's'}`,
    points,
    apply: best && !defect.assignedTo ? { label: `Assign ${best.name}`, values: { assignedTo: best.name } } : undefined,
  };
}

// Release page: readiness verdict.
export function releaseSuggestion(data: AiData): Suggestion {
  const r = releaseReadiness(data);
  if (r.ready) {
    return { tone: 'ok', headline: 'READY - all release checks pass', points: [`Pass rate ${r.pass}%`, `Coverage ${r.cov}%`, 'No open Critical or High defects'] };
  }
  return { tone: 'bad', headline: `NOT READY - ${r.reasons.length} issue(s)`, points: r.reasons.slice(0, 4) };
}

// Test execution page: progress, pass rate, blockers.
export function executionSuggestion(data: AiData): Suggestion {
  const pass = passRate(data.executions);
  const exec = executionProgress(data.testCases, data.executions);
  const chain = blockedChain(data);
  const points: string[] = [];
  if (chain.length) points.push(`${chain.reduce((n, c) => n + c.cases.length, 0)} case(s) blocked by open defects`);
  const first = chain[0];
  const headline = `${exec}% executed - pass rate ${pass}%${first ? ` - blocked by "${first.defect.title}"` : ''}`;
  return { tone: chain.length || pass < 80 ? 'warn' : exec === 100 ? 'ok' : 'info', headline, points };
}

// Test case form: quality check.
export function caseQualitySuggestion(
  data: AiData,
  form: { expectedResult?: string; steps?: unknown[]; testScenarioId?: string },
): Suggestion {
  const reasons = weakTestCase(form, data.scenarios);
  if (!reasons.length) return { tone: 'ok', headline: 'Test case looks solid', points: [] };
  return { tone: 'warn', headline: 'Strengthen this test case', points: reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)) };
}

// Requirements page: uncovered requirements.
export function coverageSuggestion(data: AiData): Suggestion {
  const { percent, uncovered } = requirementCoverage(data.requirements, data.scenarios, data.testCases);
  if (!uncovered.length) return { tone: 'ok', headline: `Coverage ${percent}% - every requirement has a test case`, points: [] };
  return {
    tone: 'warn',
    headline: `${uncovered.length} requirement(s) have no test case: ${uncovered.slice(0, 3).map((r) => r.code).join(', ')}${uncovered.length > 3 ? '...' : ''}`,
    points: uncovered.slice(0, 4).map((r) => `${r.code}: ${r.title}`),
  };
}

// ---------------------------------------------------------------------------
// Dashboard insights per role (Part B). At most 5, bad -> warn -> info -> ok.
// ---------------------------------------------------------------------------

const TONE_ORDER: Record<Insight['tone'], number> = { bad: 0, warn: 1, info: 2, ok: 3 };

export function roleInsights(role: string, me: string, data: AiData, now: number = Date.now()): Insight[] {
  const out: Insight[] = [];
  const late = lateItems(data, now);
  const lateDefects = late.filter((l) => l.kind === 'defect');
  const add = (i: Insight) => out.push(i);

  if (role === 'Test Manager') {
    const r = releaseReadiness(data);
    add({ tone: r.ready ? 'ok' : 'bad', text: r.ready ? 'Release readiness: READY' : `Release NOT READY: ${r.reasons.slice(0, 2).join('; ')}`, path: '/release-quality' });
    const risky = riskyModules(data.defects, data.executions, now);
    if (risky.length) add({ tone: 'warn', text: `Riskiest products: ${risky.map((m) => m.name).join(', ')}`, path: '/defects' });
    const byDev = new Map<string, number>();
    lateDefects.filter((l) => l.assignee).forEach((l) => byDev.set(l.assignee!, (byDev.get(l.assignee!) ?? 0) + 1));
    if (byDev.size) add({ tone: 'warn', text: `Late defects: ${[...byDev.entries()].map(([n, c]) => `${n} ${c}`).join(', ')}`, path: '/defects' });
    const reopen = reopenRate(data.defects);
    if (reopen > 0) add({ tone: reopen >= 20 ? 'warn' : 'info', text: `Reopen rate ${reopen}%`, path: '/defects' });
    const people = data.people.filter((p) => p.role === 'Developer').map((p) => ({ n: p.name, w: defectWorkload(data.defects, p.name) })).sort((a, b) => a.w - b.w);
    const leastBusy = people[0];
    if (leastBusy) add({ tone: 'info', text: `Least busy developer: ${leastBusy.n} (${leastBusy.w} open)`, path: '/defects' });
  } else if (role === 'Test Lead') {
    const review = data.testCases.filter((c) => c.status === 'READY').length;
    if (review) add({ tone: 'info', text: `${review} test case(s) waiting for review`, path: '/test-cases' });
    const unassigned = data.defects.filter((d) => d.status === 'NEW').length;
    if (unassigned) add({ tone: 'warn', text: `${unassigned} new defect(s) not assigned`, path: '/defects' });
    const flaky = flakyTests(data.executions);
    if (flaky.length) add({ tone: 'warn', text: `${flaky.length} flaky test(s): ${flaky.slice(0, 2).map((t) => t.title).join(', ')}`, path: '/test-execution' });
    const weak = data.testCases.filter((c) => c.status !== 'DEPRECATED' && weakTestCase(c, data.scenarios).length).length;
    if (weak) add({ tone: 'info', text: `${weak} weak test case(s)`, path: '/test-cases' });
  } else if (role === 'Tester') {
    const executedIds = new Set(data.executions.filter((e) => e.status !== 'PENDING').map((e) => e.testCaseId));
    const ready = data.testCases.filter((c) => c.status === 'APPROVED' && !executedIds.has(c.id)).length;
    if (ready) add({ tone: 'info', text: `${ready} approved case(s) ready to run`, path: '/test-execution' });
    const retest = data.defects.filter((d) => d.status === 'FIXED' || d.status === 'READY_FOR_RETEST').length;
    if (retest) add({ tone: 'warn', text: `${retest} defect(s) waiting for retest`, path: '/defects' });
    const mine = data.executions.filter((e) => e.executedBy === me);
    if (mine.length) add({ tone: 'info', text: `My pass rate: ${passRate(mine)}%`, path: '/test-execution' });
    const chain = blockedChain(data);
    if (chain.length) add({ tone: 'bad', text: `${chain.reduce((n, c) => n + c.cases.length, 0)} case(s) blocked by open defects`, path: '/test-execution' });
  } else if (role === 'Developer') {
    const mineLate = lateDefects.filter((l) => l.assignee === me).length;
    if (mineLate) add({ tone: 'bad', text: `${mineLate} of my defect(s) are past target`, path: '/defects' });
    const reopened = data.defects.filter((d) => d.assignedTo === me && d.status === 'REOPENED').length;
    if (reopened) add({ tone: 'warn', text: `${reopened} reopened defect(s) for me`, path: '/defects' });
    const crit = data.defects.filter((d) => d.assignedTo === me && isOpenDefect(d) && d.severity === 'CRITICAL').length;
    if (crit) add({ tone: 'bad', text: `${crit} Critical defect(s) assigned to me - fix first`, path: '/defects' });
    const open = defectWorkload(data.defects, me);
    add({ tone: 'info', text: `${open} open defect(s) assigned to me`, path: '/defects' });
  } else {
    const r = releaseReadiness(data);
    add({ tone: r.ready ? 'ok' : 'warn', text: r.ready ? 'Release status: READY' : 'Release status: NOT READY', path: '/release-quality' });
    add({ tone: 'info', text: `Pass rate ${r.pass}% - coverage ${r.cov}%` });
  }

  if (!out.length) out.push({ tone: 'ok', text: 'All clear - nothing late' });
  return out.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]).slice(0, 5);
}
