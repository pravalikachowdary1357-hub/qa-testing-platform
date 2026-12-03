// The chat brain. Order: (1) help guide, (2) live-data question, (3) fallback.
// Works offline from TestSphere's own data. No external calls.
import { GUIDE } from './testGuide';
import {
  blockedChain,
  bestAssignee,
  defectDensity,
  executionProgress,
  flakyTests,
  isOpenDefect,
  lateItems,
  openBySeverity,
  passRate,
  releaseReadiness,
  requirementCoverage,
  riskyModules,
  defectWorkload,
} from './testAI';
import type { AiData } from './testAI';
import { dailyStatusEmail, releaseSummary } from './drafts';

export interface AssistantContext {
  productName?: string;
  userName?: string;
  userEmail?: string;
  now?: number;
}

export interface AssistantAnswer {
  text: string;
  link?: string;
  fallback?: boolean;
}

export const EXAMPLE_QUESTIONS = [
  'open critical defects',
  'is release ready?',
  'what is assigned to me?',
  'what is the pass rate?',
  'which tests are flaky?',
  'which requirements have no test case?',
  'which defects are late?',
  'who is least busy?',
];

export function answer(raw: string, data: AiData, ctx: AssistantContext = {}): AssistantAnswer {
  const q = raw.toLowerCase().trim();
  const now = ctx.now ?? Date.now();
  const product = ctx.productName ?? 'all products';

  // 1. Help guide.
  const g = GUIDE.find((e) => e.keys.every((k) => q.includes(k)));
  if (g) return { text: g.answer, link: g.path };

  // 2. Drafts that need live data.
  if (/(daily|status).*(email|update|mail)|status email/.test(q)) {
    return { text: dailyStatusEmail(data, product, new Date(now)) };
  }
  if (/release summary|summari[sz]e.*release/.test(q)) {
    return { text: releaseSummary(data, product), link: '/release-quality' };
  }

  // 3. Live data.
  if (/critical/.test(q) && /(open|defect|bug)/.test(q)) {
    const n = openBySeverity(data.defects, 'CRITICAL');
    return { text: `${n} open Critical defect${n === 1 ? '' : 's'} in ${product}.`, link: '/defects' };
  }
  if (/\b(high|major)\b/.test(q) && /(open|defect|bug)/.test(q)) {
    const n = openBySeverity(data.defects, 'MAJOR');
    return { text: `${n} open High defect${n === 1 ? '' : 's'} in ${product}.`, link: '/defects' };
  }
  if (/pass rate/.test(q)) {
    return { text: `Pass rate in ${product}: ${passRate(data.executions)}% (latest result per test case).`, link: '/test-execution' };
  }
  if (/release/.test(q) && /(ready|readiness)/.test(q)) {
    const r = releaseReadiness(data);
    return { text: r.ready ? `READY - ${product} passes every release check.` : `NOT READY - ${r.reasons.join('; ')}`, link: '/release-quality' };
  }
  if (/(most|risky|worst)/.test(q) && /(defect|module|product|risk)/.test(q)) {
    const risky = riskyModules(data.defects, data.executions, now);
    if (risky.length) return { text: `Risky products: ${risky.map((m) => `${m.name} (score ${m.score})`).join(', ')}.`, link: '/defects' };
    const dens = defectDensity(data.defects, data.executions);
    const top = dens[0];
    return { text: top ? `Most defects: ${top.name} (${top.defects}).` : 'No defects recorded yet.', link: '/defects' };
  }
  if (/(my work|assigned to me|my defects|assigned to)/.test(q)) {
    const me = ctx.userName;
    const mine = data.defects.filter((d) => isOpenDefect(d) && me && d.assignedTo === me);
    return {
      text: mine.length
        ? `You have ${mine.length} open defect${mine.length === 1 ? '' : 's'}: ${mine.slice(0, 5).map((d) => d.title).join('; ')}.`
        : 'Nothing is assigned to you.',
      link: '/defects',
    };
  }
  if (/flaky/.test(q)) {
    const f = flakyTests(data.executions);
    return { text: f.length ? `Flaky tests: ${f.map((t) => t.title).join(', ')}` : 'No flaky tests found.', link: '/test-execution' };
  }
  if (/(coverage|uncovered|no test case)/.test(q)) {
    const c = requirementCoverage(data.requirements, data.scenarios, data.testCases);
    return {
      text: `Coverage ${c.percent}%.${c.uncovered.length ? ` Uncovered: ${c.uncovered.slice(0, 5).map((r) => r.code).join(', ')}` : ''}`,
      link: '/requirements',
    };
  }
  if (/(late|overdue|past target|sla)/.test(q)) {
    const late = lateItems(data, now);
    return {
      text: late.length ? `${late.length} late item(s): ${late.slice(0, 4).map((l) => `${l.title} (${l.daysLate}d late, ${l.ownerRole})`).join('; ')}` : 'Nothing is late.',
      link: '/defects',
    };
  }
  if (/(busy|least busy|who should|workload)/.test(q)) {
    const firstDefect = data.defects[0];
    const best = firstDefect ? bestAssignee(data, firstDefect.productId) : null;
    if (best) return { text: `${best.name} is least busy (${best.load} open defect${best.load === 1 ? '' : 's'}).`, link: '/defects' };
    const people = data.people.filter((p) => p.role === 'Developer');
    const first = people[0];
    return { text: first ? `${first.name} (${defectWorkload(data.defects, first.name)} open).` : 'No developers found. Add Developer users.' };
  }
  if (/(executed|progress|how much)/.test(q)) {
    return { text: `${executionProgress(data.testCases, data.executions)}% of test cases in ${product} have a result.`, link: '/test-execution' };
  }
  if (/(blocked|blocker)/.test(q)) {
    const chain = blockedChain(data);
    return {
      text: chain.length ? chain.map((b) => `${b.defect.title} blocks ${b.cases.length} case(s)`).join('; ') : 'No cases are blocked by open defects.',
      link: '/test-execution',
    };
  }

  return {
    text: 'I can help with test cases, defects, executions, coverage and release status. Try: "open critical defects", "is release ready?", "what is assigned to me?".',
    fallback: true,
  };
}
