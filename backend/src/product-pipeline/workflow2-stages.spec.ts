import { buildWorkflow2Stages, type PipelineJobInput } from './workflow2-stages';

const job = (over: Partial<PipelineJobInput> & { id: string }): PipelineJobInput => ({ status: 'SUCCEEDED', retryOfJobId: null, hasEvidence: true, ...over });

describe('buildWorkflow2Stages', () => {
  it('shows every step as not started when there is nothing yet', () => {
    const s = buildWorkflow2Stages([], []);
    expect(Object.values(s).map((x) => x.state)).toEqual(Array(6).fill('NOT_STARTED'));
  });

  it('registered but unverified target: registration done, security check in progress', () => {
    const s = buildWorkflow2Stages([{ status: 'PENDING' }], []);
    expect(s.targets.state).toBe('DONE');
    expect(s.targetcheck.state).toBe('IN_PROGRESS');
  });

  it('verified target and successful runs with evidence complete the main steps', () => {
    const s = buildWorkflow2Stages([{ status: 'VERIFIED' }], [job({ id: 'a' }), job({ id: 'b' })]);
    expect(s.targetcheck.state).toBe('DONE');
    expect(s.runs.state).toBe('DONE');
    expect(s.worker.state).toBe('DONE');
    expect(s.center.state).toBe('DONE');
    expect(s.retest.state).toBe('NOT_STARTED');
  });

  it('a queued or running job keeps Run & queue in progress', () => {
    const s = buildWorkflow2Stages([{ status: 'VERIFIED' }], [job({ id: 'a', status: 'QUEUED', hasEvidence: false })]);
    expect(s.runs.state).toBe('IN_PROGRESS');
    expect(s.worker.state).toBe('IN_PROGRESS');
  });

  it('a failed run needs attention until a retry of it succeeds', () => {
    const failed = job({ id: 'f', status: 'FAILED' });
    expect(buildWorkflow2Stages([{ status: 'VERIFIED' }], [failed]).center.state).toBe('ATTENTION');
    const retry = job({ id: 'r', retryOfJobId: 'f' });
    const s = buildWorkflow2Stages([{ status: 'VERIFIED' }], [failed, retry]);
    expect(s.center.state).toBe('DONE');
    expect(s.retest.state).toBe('DONE');
  });

  it('a suspended-only target set needs attention', () => {
    expect(buildWorkflow2Stages([{ status: 'SUSPENDED' }], []).targetcheck.state).toBe('ATTENTION');
  });

  it('a failed retest counts as passed once a retry of it succeeds', () => {
    const jobs = [
      job({ id: 'f', status: 'FAILED' }),
      job({ id: 'r1', status: 'FAILED', retryOfJobId: 'f' }),
      job({ id: 'r2', retryOfJobId: 'r1' }),
      job({ id: 'r3', retryOfJobId: 'f' }),
    ];
    const s = buildWorkflow2Stages([{ status: 'VERIFIED' }], jobs);
    expect(s.center.state).toBe('DONE');
    expect(s.retest.state).toBe('DONE');
    expect(s.retest.summary).toBe('3/3 retest(s) passed');
  });

  it('a failed retest with no later success keeps retesting in progress', () => {
    const jobs = [job({ id: 'f', status: 'FAILED' }), job({ id: 'r1', status: 'FAILED', retryOfJobId: 'f' })];
    const s = buildWorkflow2Stages([{ status: 'VERIFIED' }], jobs);
    expect(s.center.state).toBe('ATTENTION');
    expect(s.retest.state).toBe('IN_PROGRESS');
    expect(s.retest.summary).toBe('0/1 retest(s) passed');
  });

  it('a retest that is still running is in progress', () => {
    const s = buildWorkflow2Stages([{ status: 'VERIFIED' }], [job({ id: 'f', status: 'FAILED' }), job({ id: 'r', status: 'RUNNING', retryOfJobId: 'f', hasEvidence: false })]);
    expect(s.retest.state).toBe('IN_PROGRESS');
  });
});
