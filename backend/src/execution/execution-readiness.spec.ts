import { buildExecutionReadiness, countLatestFailedRuns, executionReadinessGates, workflow2Enabled } from './execution-readiness';

describe('execution readiness', () => {
  it('is off unless WORKFLOW2_ENABLED is exactly true', () => {
    expect(workflow2Enabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(workflow2Enabled({ WORKFLOW2_ENABLED: '1' } as NodeJS.ProcessEnv)).toBe(false);
    expect(workflow2Enabled({ WORKFLOW2_ENABLED: 'true' } as NodeJS.ProcessEnv)).toBe(true);
  });

  it('counts only the latest run of each test, so a good retry clears an old failure', () => {
    const rows = [
      { sourceEntityId: 'a', status: 'SUCCEEDED' }, // newest for a
      { sourceEntityId: 'a', status: 'FAILED' },
      { sourceEntityId: 'b', status: 'FAILED' },
      { sourceEntityId: 'c', status: 'TIMED_OUT' },
      { sourceEntityId: 'd', status: 'CANCELLED' },
      { sourceEntityId: null, status: 'FAILED' },
    ];
    expect(countLatestFailedRuns(rows)).toBe(2);
  });

  it('asks for attention only when something is wrong', () => {
    expect(buildExecutionReadiness({ activeRuns: 0, failedRuns: 0, failedDatabaseTests: 0 }).attention).toBe(false);
    const r = buildExecutionReadiness({ activeRuns: 1, failedRuns: 2, failedDatabaseTests: 3 });
    expect(r.attention).toBe(true);
    expect(r.messages).toHaveLength(3);
  });

  it('turns each problem into a WARNING gate (never BLOCKING)', () => {
    const gates = executionReadinessGates(buildExecutionReadiness({ activeRuns: 1, failedRuns: 1, failedDatabaseTests: 1 }));
    expect(gates.map((g) => g.key)).toEqual(['no_failed_database_tests', 'no_failed_queued_runs', 'no_unfinished_queued_runs']);
    expect(gates.every((g) => g.impact === 'WARNING' && g.passed === false)).toBe(true);
    const clean = executionReadinessGates(buildExecutionReadiness({ activeRuns: 0, failedRuns: 0, failedDatabaseTests: 0 }));
    expect(clean.every((g) => g.passed)).toBe(true);
  });
});
