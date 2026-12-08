/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
import { JobQueue, QueueLimitError, type SqlExecutor } from './job-queue';

// Integration tests: they need a real PostgreSQL database that already has the
// migrations applied. Set TEST_DATABASE_URL to a SCRATCH database, never a
// live one -- the tests delete every row in execution_jobs.
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/scratch npx jest job-queue
const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

maybe('JobQueue (PostgreSQL)', () => {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url, max: 12 });
  const db: SqlExecutor = {
    query: async (text, params) => (await pool.query(text, params)).rows,
  };
  const queue = new JobQueue(db);
  const orgA = 'queue-test-org-a';
  const orgB = 'queue-test-org-b';

  const expire = (id: string, field = 'lease_expires_at') =>
    pool.query(`UPDATE execution_jobs SET ${field} = now() - interval '1 minute' WHERE id = $1`, [id]);
  const row = async (id: string) =>
    (await pool.query('SELECT * FROM execution_jobs WHERE id = $1', [id])).rows[0];

  beforeAll(async () => {
    await pool.query(
      `INSERT INTO organizations (id, name, updated_at) VALUES ($1, 'Queue Test A', now()), ($2, 'Queue Test B', now())
       ON CONFLICT (id) DO NOTHING`,
      [orgA, orgB],
    );
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM execution_jobs WHERE organization_id = ANY($1)', [[orgA, orgB]]);
  });

  afterAll(async () => {
    await pool.query('DELETE FROM execution_jobs WHERE organization_id = ANY($1)', [[orgA, orgB]]);
    await pool.query('DELETE FROM organizations WHERE id = ANY($1)', [[orgA, orgB]]);
    await pool.end();
  });

  it('claims by priority, then age, and respects run_at and type', async () => {
    const low = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, priority: 0 });
    const high = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, priority: 5 });
    const later = await queue.enqueue({
      type: 'API_TEST',
      organizationId: orgA,
      priority: 99,
      runAt: new Date(Date.now() + 3_600_000),
    });
    const load = await queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA, priority: 50 });

    const first = await queue.claim('w1', ['API_TEST'], 30_000);
    expect(first?.id).toBe(high.job.id);
    expect(first?.status).toBe('RUNNING');
    expect(first?.attempts).toBe(1);
    expect(first?.claimedBy).toBe('w1');
    expect(first?.leaseExpiresAt).toBeInstanceOf(Date);

    const second = await queue.claim('w1', ['API_TEST'], 30_000);
    expect(second?.id).toBe(low.job.id);
    expect(await queue.claim('w1', ['API_TEST'], 30_000)).toBeNull(); // the future job is not runnable yet
    expect((await queue.claim('w2', ['LOAD_TEST'], 30_000))?.id).toBe(load.job.id);
    expect((await row(later.job.id)).status).toBe('QUEUED');
    expect(await queue.claim('w1', [], 30_000)).toBeNull();
  });

  it('never gives the same job to two workers, even when they race', async () => {
    for (let i = 0; i < 30; i += 1) await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    const workers = Array.from({ length: 10 }, (_, i) => `worker-${i}`);
    const claimed = (
      await Promise.all(
        workers.map(async (worker) => {
          const mine: string[] = [];
          for (;;) {
            const job = await queue.claim(worker, ['API_TEST'], 30_000);
            if (!job) return mine;
            mine.push(job.id);
          }
        }),
      )
    ).flat();
    expect(claimed).toHaveLength(30);
    expect(new Set(claimed).size).toBe(30);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM execution_jobs WHERE status = 'RUNNING' AND attempts = 1`);
    expect(rows[0].n).toBe(30);
  });

  it('heartbeat renews the lease only for the owning worker', async () => {
    const { job } = await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    await queue.claim('w1', ['API_TEST'], 1_000);
    await expire(job.id);
    expect(await queue.heartbeat(job.id, 'someone-else', 30_000)).toEqual({ ok: false, cancelRequested: false });
    expect(await queue.heartbeat(job.id, 'w1', 30_000)).toEqual({ ok: true, cancelRequested: false });
    expect((await row(job.id)).lease_expires_at.getTime()).toBeGreaterThan(Date.now() + 20_000);
  });

  it('completes a job once, and only for the owning worker', async () => {
    const { job } = await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    await queue.claim('w1', ['API_TEST'], 30_000);
    expect(await queue.complete(job.id, 'intruder', { status: 'SUCCEEDED' })).toBeNull();
    const done = await queue.complete(job.id, 'w1', { status: 'SUCCEEDED', result: { passed: true, statusCode: 200 } });
    expect(done?.status).toBe('SUCCEEDED');
    expect(done?.result).toEqual({ passed: true, statusCode: 200 });
    expect(done?.finishedAt).toBeInstanceOf(Date);
    expect(await queue.complete(job.id, 'w1', { status: 'FAILED', errorMessage: 'late' })).toBeNull();
    expect((await row(job.id)).status).toBe('SUCCEEDED');
  });

  it('retries a retryable failure with back-off until attempts are used up', async () => {
    const { job } = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, maxAttempts: 2 });
    await queue.claim('w1', ['API_TEST'], 30_000);
    const back = await queue.complete(job.id, 'w1', { status: 'FAILED', errorMessage: 'connection reset', retryable: true });
    expect(back?.status).toBe('QUEUED');
    expect(back?.claimedBy).toBeNull();
    expect(back?.runAt.getTime()).toBeGreaterThan(Date.now() + 20_000); // 30 s back-off
    expect(await queue.claim('w1', ['API_TEST'], 30_000)).toBeNull(); // not runnable yet

    await expire(job.id, 'run_at');
    const second = await queue.claim('w1', ['API_TEST'], 30_000);
    expect(second?.attempts).toBe(2);
    const final = await queue.complete(job.id, 'w1', { status: 'FAILED', errorMessage: 'still failing', retryable: true });
    expect(final?.status).toBe('FAILED');
    expect(final?.errorMessage).toBe('still failing');
  });

  it('does not retry a non-retryable failure', async () => {
    const { job } = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, maxAttempts: 3 });
    await queue.claim('w1', ['API_TEST'], 30_000);
    const done = await queue.complete(job.id, 'w1', { status: 'FAILED', errorMessage: 'bad request' });
    expect(done?.status).toBe('FAILED');
  });

  it('cancels a queued job at once and a running job through its heartbeat', async () => {
    const queued = await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    const cancelledQueued = await queue.requestCancel(queued.job.id, null, orgA);
    expect(cancelledQueued.outcome).toBe('cancelled');
    expect(cancelledQueued.job?.status).toBe('CANCELLED');
    expect(await queue.claim('w1', ['API_TEST'], 30_000)).toBeNull();

    const running = await queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA });
    await queue.claim('w1', ['LOAD_TEST'], 30_000);
    const requested = await queue.requestCancel(running.job.id, null, orgA);
    expect(requested.outcome).toBe('cancel_requested');
    expect(requested.job?.status).toBe('RUNNING');
    expect(await queue.heartbeat(running.job.id, 'w1', 30_000)).toEqual({ ok: true, cancelRequested: true });

    // a worker that finishes after a cancel request still ends up CANCELLED
    const done = await queue.complete(running.job.id, 'w1', { status: 'SUCCEEDED', result: { partial: true } });
    expect(done?.status).toBe('CANCELLED');
    expect((await queue.requestCancel(running.job.id, null, orgA)).outcome).toBe('noop');
  });

  it('does not let one organisation cancel, read or retry another organisation\'s job', async () => {
    const { job } = await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    expect((await queue.requestCancel(job.id, null, orgB)).outcome).toBe('noop');
    expect(await queue.getJob(job.id, orgB)).toBeNull();
    expect((await row(job.id)).status).toBe('QUEUED');
    await queue.requestCancel(job.id, null, orgA);
    expect(await queue.retry(job.id, null, orgB)).toBeNull();
  });

  it('retries a finished job as a new job linked to the original', async () => {
    const { job } = await queue.enqueue({
      type: 'LOAD_TEST',
      organizationId: orgA,
      payload: { performanceTestId: 'p1' },
      sourceEntityType: 'PerformanceTest',
      sourceEntityId: 'p1',
      maxAttempts: 2,
    });
    await queue.claim('w1', ['LOAD_TEST'], 30_000);
    expect(await queue.retry(job.id, null, orgA)).toBeNull(); // still running: nothing to retry
    await queue.complete(job.id, 'w1', { status: 'FAILED', errorMessage: 'boom' });

    const again = await queue.retry(job.id, null, orgA);
    expect(again?.id).not.toBe(job.id);
    expect(again?.status).toBe('QUEUED');
    expect(again?.retryOfJobId).toBe(job.id);
    expect(again?.attempts).toBe(0);
    expect(again?.payload).toEqual({ performanceTestId: 'p1' });
    expect((await row(job.id)).status).toBe('FAILED'); // history untouched
  });

  it('sweeps an expired lease back to the queue, or fails it when no attempts are left', async () => {
    const retryable = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, maxAttempts: 2 });
    const exhausted = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, maxAttempts: 1 });
    await queue.claim('w1', ['API_TEST'], 30_000);
    await queue.claim('w1', ['API_TEST'], 30_000);
    await expire(retryable.job.id);
    await expire(exhausted.job.id);
    expect(await queue.sweep()).toEqual({ requeued: 1, failed: 1, timedOut: 0, cancelled: 0 });
    const back = await row(retryable.job.id);
    expect(back.status).toBe('QUEUED');
    expect(back.claimed_by).toBeNull();
    expect(back.run_at.getTime()).toBeGreaterThan(Date.now());
    expect((await row(exhausted.job.id)).status).toBe('FAILED');
    expect(await queue.sweep()).toEqual({ requeued: 0, failed: 0, timedOut: 0, cancelled: 0 });
  });

  it('leaves a job with a live lease alone', async () => {
    await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    await queue.claim('w1', ['API_TEST'], 60_000);
    expect(await queue.sweep()).toEqual({ requeued: 0, failed: 0, timedOut: 0, cancelled: 0 });
  });

  it('times out a running job that outlives its timeout, even with a live lease', async () => {
    const { job } = await queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA, timeoutMs: 5_000 });
    await queue.claim('w1', ['LOAD_TEST'], 600_000);
    await expire(job.id, 'started_at');
    expect((await queue.sweep()).timedOut).toBe(1);
    const timedOut = await row(job.id);
    expect(timedOut.status).toBe('TIMED_OUT');
    expect(timedOut.error_message).toMatch(/Timed out after 5 seconds/);
    expect(await queue.heartbeat(job.id, 'w1', 30_000)).toEqual({ ok: false, cancelRequested: false });
  });

  it('finishes a cancelled job whose worker disappeared', async () => {
    const { job } = await queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA });
    await queue.claim('w1', ['LOAD_TEST'], 30_000);
    await queue.requestCancel(job.id, null, orgA);
    await expire(job.id);
    expect((await queue.sweep()).cancelled).toBe(1);
    expect((await row(job.id)).status).toBe('CANCELLED');
  });

  it('returns the same job for a repeated idempotency key', async () => {
    const first = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, idempotencyKey: 'click-1' });
    const second = await queue.enqueue({ type: 'API_TEST', organizationId: orgA, idempotencyKey: 'click-1' });
    const otherOrg = await queue.enqueue({ type: 'API_TEST', organizationId: orgB, idempotencyKey: 'click-1' });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(otherOrg.job.id).not.toBe(first.job.id);
    expect((await pool.query('SELECT count(*)::int AS n FROM execution_jobs')).rows[0].n).toBe(2);
  });

  it('enforces per-organisation and per-type limits', async () => {
    const limits = { maxActivePerOrganization: 3, maxActivePerType: 2 };
    await queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA }, limits);
    await queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA }, limits);
    await expect(queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA }, limits)).rejects.toBeInstanceOf(QueueLimitError);
    await queue.enqueue({ type: 'API_TEST', organizationId: orgA }, limits);
    await expect(queue.enqueue({ type: 'API_TEST', organizationId: orgA }, limits)).rejects.toBeInstanceOf(QueueLimitError);
    // another organisation is not affected
    await expect(queue.enqueue({ type: 'LOAD_TEST', organizationId: orgB }, limits)).resolves.toBeDefined();
    // finishing work frees capacity
    const claimed = await queue.claim('w1', ['LOAD_TEST'], 30_000);
    await queue.complete(claimed!.id, 'w1', { status: 'SUCCEEDED' });
    await expect(queue.enqueue({ type: 'LOAD_TEST', organizationId: orgA }, limits)).resolves.toBeDefined();
  });

  it('accepts logs only from the worker that owns the running job', async () => {
    const { job } = await queue.enqueue({ type: 'API_TEST', organizationId: orgA });
    expect(await queue.appendLog(job.id, 'w1', 'INFO', 'before claim')).toBe(false);
    await queue.claim('w1', ['API_TEST'], 30_000);
    expect(await queue.appendLog(job.id, 'intruder', 'INFO', 'nope')).toBe(false);
    expect(await queue.appendLog(job.id, 'w1', 'INFO', 'sending request')).toBe(true);
    expect(await queue.appendLog(job.id, 'w1', 'ERROR', 'x'.repeat(20_000))).toBe(true);
    await queue.appendSystemLog(job.id, 'WARN', 'sweeper note');
    const logs = await queue.listLogs(job.id);
    expect(logs.map((l) => l.level)).toEqual(['INFO', 'ERROR', 'WARN']);
    expect(logs[1].message.length).toBeLessThan(8100);
    expect(logs[1].message.endsWith('(truncated)')).toBe(true);
    const afterFirst = await queue.listLogs(job.id, { after: logs[0].createdAt });
    expect(afterFirst.length).toBeLessThan(3);
    await queue.complete(job.id, 'w1', { status: 'SUCCEEDED' });
    expect(await queue.appendLog(job.id, 'w1', 'INFO', 'after finish')).toBe(false);
  });
});
