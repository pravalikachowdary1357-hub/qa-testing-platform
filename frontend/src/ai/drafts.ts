// "Draft with AI": templates that fill text. The user edits and saves; nothing is saved here.
import type { ApiDefectSeverity } from '../types/defect';
import type { ApiTestCase } from '../types/testCase';
import type { ApiTestExecution } from '../types/testExecution';
import type { ApiRequirement } from '../types/requirement';
import {
  blockedChain,
  executionProgress,
  openBySeverity,
  passRate,
  releaseReadiness,
  riskyModules,
  isOpenDefect,
} from './testAI';
import type { AiData } from './testAI';

const CRITICAL_MODULES = /payment|login|security|auth|checkout|billing/i;

// Critical if the product/module is Payments/Login/Security and it blocks a flow,
// else High when the test priority is High or Critical, else Medium.
export function suggestSeverity(
  moduleName: string,
  blocksFlow: boolean,
  testPriority?: string | null,
): ApiDefectSeverity {
  if (CRITICAL_MODULES.test(moduleName) && blocksFlow) return 'CRITICAL';
  if (testPriority === 'HIGH' || testPriority === 'CRITICAL') return 'MAJOR';
  return 'MINOR';
}

export function draftDefectTitle(moduleName: string, action: string, actual: string): string {
  return `${moduleName} - ${action} fails: ${actual}`.slice(0, 160);
}

export interface DefectDraft {
  title: string;
  stepsToReproduce: string;
  expectedResult: string;
  actualResult: string;
  severity: ApiDefectSeverity;
  description: string;
}

export function draftDefectFromExecution(
  testCase: ApiTestCase | undefined,
  execution: ApiTestExecution,
  moduleName: string,
): DefectDraft {
  const steps = (testCase?.steps ?? [])
    .slice()
    .sort((a, b) => a.stepNumber - b.stepNumber)
    .map((s, i) => `${i + 1}. ${s.action}`)
    .join('\n');
  const expected = testCase?.expectedResult ?? execution.testCase?.expectedResult ?? '';
  const actual = execution.actualResult ?? 'Test failed.';
  const title = draftDefectTitle(moduleName, execution.testCase?.title ?? 'Test', actual);
  const env = execution.environment?.name ?? 'unknown';
  return {
    title,
    stepsToReproduce: steps || `1. Run test case "${execution.testCase?.title ?? ''}".`,
    expectedResult: expected,
    actualResult: actual,
    severity: suggestSeverity(moduleName, execution.status === 'BLOCKED', testCase?.priority),
    description: `Found while running "${execution.testCase?.title ?? 'a test case'}" in ${env}.`,
  };
}

export interface TestCaseDraft {
  title: string;
  steps: { action: string; expectedResult: string }[];
  expectedResult: string;
}

// Three cases from a requirement: positive, negative, boundary.
export function draftTestCasesFromRequirement(req: Pick<ApiRequirement, 'title'>): TestCaseDraft[] {
  const placeholder = (kind: string) => [
    { action: `Open the screen for "${req.title}"`, expectedResult: 'Screen loads' },
    { action: `Enter ${kind} data`, expectedResult: 'Input is accepted for validation' },
    { action: 'Submit', expectedResult: 'Result is shown' },
  ];
  return [
    { title: `Verify ${req.title} works with valid input`, steps: placeholder('valid'), expectedResult: 'The feature works as described.' },
    { title: `Verify ${req.title} rejects invalid input`, steps: placeholder('invalid'), expectedResult: 'A clear error is shown and nothing is saved.' },
    { title: `Verify ${req.title} at minimum and maximum limits`, steps: placeholder('minimum and maximum limit'), expectedResult: 'Limits are enforced correctly.' },
  ];
}

export function dailyStatusEmail(data: AiData, productName: string, now: Date = new Date()): string {
  const done = data.testCases.filter((c) => c.status !== 'DEPRECATED').length;
  const progress = executionProgress(data.testCases, data.executions);
  const executedCount = Math.round((progress / 100) * done);
  const blockers = blockedChain(data).map((b) => `${b.defect.title} blocks ${b.cases.length} case(s)`);
  return [
    `Subject: Test status - ${productName} - ${now.toDateString()}`,
    '',
    `Executed ${executedCount}/${done} (${progress}%)`,
    `Pass rate ${passRate(data.executions)}%`,
    `Open Critical ${openBySeverity(data.defects, 'CRITICAL')}, High ${openBySeverity(data.defects, 'MAJOR')}`,
    `Blockers: ${blockers.length ? blockers.join('; ') : 'none'}`,
    'Plan for tomorrow: continue execution, retest fixed defects, review open Critical and High defects.',
  ].join('\n');
}

export function releaseSummary(data: AiData, productName: string): string {
  const r = releaseReadiness(data);
  const risky = riskyModules(data.defects, data.executions).map((m) => m.name).join(', ') || 'none';
  const open = data.defects.filter(isOpenDefect).slice(0, 5);
  return [
    `Release summary - ${productName}`,
    `Verdict: ${r.ready ? 'READY' : 'NOT READY'}${r.reasons.length ? ` (${r.reasons.join('; ')})` : ''}`,
    `Top risky products: ${risky}`,
    'Open defects:',
    ...(open.length ? open.map((d) => `- [${d.severity}] ${d.title} (${d.status})`) : ['- none']),
  ].join('\n');
}
