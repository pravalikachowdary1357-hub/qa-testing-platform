import type { PrismaService } from '../prisma.service';

// Workflow 2 only: how the queued-run results show up next to UAT and Release
// readiness. Everything here is OFF unless WORKFLOW2_ENABLED=true, so with the
// switch off, Release readiness and UAT answer exactly as they did before.

export const workflow2Enabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.WORKFLOW2_ENABLED === 'true';

export interface ExecutionReadiness {
  activeRuns: number;
  failedRuns: number;
  failedDatabaseTests: number;
  /** True when something needs a look before UAT sign-off / release. */
  attention: boolean;
  messages: string[];
}

export interface ReadinessGate {
  key: string;
  label: string;
  impact: 'WARNING';
  passed: boolean;
  detail: string;
}

/** Rows must be newest first. Only the LATEST run of each saved test counts, so a good retry clears an old failure. */
export function countLatestFailedRuns(rows: Array<{ sourceEntityId: string | null; status: string }>): number {
  const seen = new Set<string>();
  let failed = 0;
  for (const row of rows) {
    if (!row.sourceEntityId || seen.has(row.sourceEntityId)) continue;
    seen.add(row.sourceEntityId);
    if (row.status === 'FAILED' || row.status === 'TIMED_OUT') failed += 1;
  }
  return failed;
}

export function buildExecutionReadiness(input: { activeRuns: number; failedRuns: number; failedDatabaseTests: number }): ExecutionReadiness {
  const messages: string[] = [];
  if (input.activeRuns > 0) messages.push(`${input.activeRuns} test run(s) are still queued or running.`);
  if (input.failedRuns > 0) messages.push(`${input.failedRuns} saved test(s) failed on their latest queued run.`);
  if (input.failedDatabaseTests > 0) messages.push(`${input.failedDatabaseTests} database test(s) last failed.`);
  return { ...input, attention: messages.length > 0, messages };
}

export function executionReadinessGates(r: ExecutionReadiness): ReadinessGate[] {
  return [
    {
      key: 'no_failed_database_tests',
      label: 'No failing database test results',
      impact: 'WARNING',
      passed: r.failedDatabaseTests === 0,
      detail: r.failedDatabaseTests === 0 ? 'No failing database test results.' : `${r.failedDatabaseTests} database test(s) last failed.`,
    },
    {
      key: 'no_failed_queued_runs',
      label: 'No test whose latest queued run failed',
      impact: 'WARNING',
      passed: r.failedRuns === 0,
      detail:
        r.failedRuns === 0
          ? 'The latest queued run of every test did not fail.'
          : `${r.failedRuns} saved test(s) failed on their latest queued run. Run them again from the Execution Center once fixed.`,
    },
    {
      key: 'no_unfinished_queued_runs',
      label: 'No test runs still queued or running',
      impact: 'WARNING',
      passed: r.activeRuns === 0,
      detail: r.activeRuns === 0 ? 'Nothing is waiting in the queue.' : `${r.activeRuns} test run(s) are still queued or running, so results are incomplete.`,
    },
  ];
}

export async function loadExecutionReadiness(prisma: PrismaService, productId: string): Promise<ExecutionReadiness> {
  const [activeRuns, jobs, failedDatabaseTests] = await Promise.all([
    prisma.executionJob.count({ where: { productId, status: { in: ['QUEUED', 'RUNNING'] } } }),
    prisma.executionJob.findMany({
      where: { productId, type: { in: ['API_TEST', 'LOAD_TEST', 'DATABASE_TEST'] }, sourceEntityId: { not: null } },
      select: { sourceEntityId: true, status: true },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    }),
    prisma.databaseTest.count({ where: { productId, lastRunStatus: { in: ['FAILED', 'ERROR'] } } }),
  ]);
  return buildExecutionReadiness({ activeRuns, failedRuns: countLatestFailedRuns(jobs), failedDatabaseTests });
}
