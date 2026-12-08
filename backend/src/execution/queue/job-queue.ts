// PostgreSQL-backed execution queue (TS-EXE-01) written as plain SQL so it
// has no dependency on the generated Prisma client and can be tested against
// any PostgreSQL database. It is only ever run inside the API process (the
// worker gateway); workers never hold database credentials.
//
// Concurrency model
//   * claim():   one atomic UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP
//                LOCKED LIMIT 1), so two workers can never receive the same job.
//   * lease:     a claimed job carries lease_expires_at; the worker renews it
//                with heartbeat(). If the worker dies, sweep() returns the job
//                to the queue (or fails it when attempts are used up).
//   * timeout:   sweep() ends a RUNNING job that outlived its timeout_ms.
//   * cancel:    a QUEUED job is cancelled at once; a RUNNING job gets
//                cancel_requested_at, which the worker sees on its next heartbeat.

export interface SqlExecutor {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export type ExecutionJobType = 'API_TEST' | 'API_TEST_BATCH' | 'LOAD_TEST' | 'DATABASE_TEST' | 'BROWSER_TEST';
export type ExecutionJobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT';
export type ExecutionLogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export const TERMINAL_STATUSES: readonly ExecutionJobStatus[] = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT'];
export const RETRYABLE_SOURCE_STATUSES: readonly ExecutionJobStatus[] = ['FAILED', 'TIMED_OUT', 'CANCELLED'];

export interface ExecutionJobRow {
  id: string;
  organizationId: string | null;
  productId: string | null;
  environmentId: string | null;
  testTargetId: string | null;
  type: ExecutionJobType;
  status: ExecutionJobStatus;
  priority: number;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  errorMessage: string | null;
  sourceEntityType: string | null;
  sourceEntityId: string | null;
  attempts: number;
  maxAttempts: number;
  timeoutMs: number;
  runAt: Date;
  claimedBy: string | null;
  heartbeatAt: Date | null;
  leaseExpiresAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  cancelRequestedAt: Date | null;
  cancelRequestedByUserId: string | null;
  retryOfJobId: string | null;
  idempotencyKey: string | null;
  requestedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnqueueInput {
  type: ExecutionJobType;
  organizationId?: string | null;
  productId?: string | null;
  environmentId?: string | null;
  testTargetId?: string | null;
  payload?: Record<string, unknown>;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  priority?: number;
  maxAttempts?: number;
  timeoutMs?: number;
  runAt?: Date;
  idempotencyKey?: string | null;
  requestedByUserId?: string | null;
  retryOfJobId?: string | null;
}

export interface EnqueueLimits {
  /** Active (QUEUED + RUNNING) jobs allowed for the organisation. */
  maxActivePerOrganization?: number;
  /** Active jobs allowed for the organisation of the same type. */
  maxActivePerType?: number;
}

export class QueueLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueLimitError';
  }
}

export const JOB_COLUMNS = `
  j."id" AS "id",
  j."organization_id" AS "organizationId",
  j."product_id" AS "productId",
  j."environment_id" AS "environmentId",
  j."test_target_id" AS "testTargetId",
  j."type"::text AS "type",
  j."status"::text AS "status",
  j."priority" AS "priority",
  j."payload" AS "payload",
  j."result" AS "result",
  j."error_message" AS "errorMessage",
  j."source_entity_type" AS "sourceEntityType",
  j."source_entity_id" AS "sourceEntityId",
  j."attempts" AS "attempts",
  j."max_attempts" AS "maxAttempts",
  j."timeout_ms" AS "timeoutMs",
  j."run_at" AS "runAt",
  j."claimed_by" AS "claimedBy",
  j."heartbeat_at" AS "heartbeatAt",
  j."lease_expires_at" AS "leaseExpiresAt",
  j."started_at" AS "startedAt",
  j."finished_at" AS "finishedAt",
  j."cancel_requested_at" AS "cancelRequestedAt",
  j."cancel_requested_by_user_id" AS "cancelRequestedByUserId",
  j."retry_of_job_id" AS "retryOfJobId",
  j."idempotency_key" AS "idempotencyKey",
  j."requested_by_user_id" AS "requestedByUserId",
  j."created_at" AS "createdAt",
  j."updated_at" AS "updatedAt"`;

const MAX_LOG_MESSAGE = 8000;
const MAX_BACKOFF_SECONDS = 600;
const BASE_BACKOFF_SECONDS = 30;

export interface CompleteInput {
  status: 'SUCCEEDED' | 'FAILED';
  result?: Record<string, unknown> | null;
  errorMessage?: string | null;
  /** FAILED only: put the job back in the queue when attempts remain. */
  retryable?: boolean;
}

export interface SweepResult {
  requeued: number;
  failed: number;
  timedOut: number;
  cancelled: number;
}

export class JobQueue {
  constructor(private readonly db: SqlExecutor) {}

  async enqueue(
    input: EnqueueInput,
    limits: EnqueueLimits = {},
  ): Promise<{ job: ExecutionJobRow; created: boolean }> {
    const organizationId = input.organizationId ?? null;
    const idempotencyKey = input.idempotencyKey ?? null;

    if (idempotencyKey && organizationId) {
      const existing = await this.db.query<ExecutionJobRow>(
        `SELECT ${JOB_COLUMNS} FROM "execution_jobs" j WHERE j."organization_id" = $1 AND j."idempotency_key" = $2`,
        [organizationId, idempotencyKey],
      );
      if (existing[0]) return { job: existing[0], created: false };
    }

    const maxOrg = limits.maxActivePerOrganization ?? null;
    const maxType = limits.maxActivePerType ?? null;
    const rows = await this.db.query<ExecutionJobRow>(
      `INSERT INTO "execution_jobs" (
         "id", "organization_id", "product_id", "environment_id", "test_target_id", "type", "priority", "payload",
         "source_entity_type", "source_entity_id", "max_attempts", "timeout_ms", "run_at", "idempotency_key",
         "requested_by_user_id", "retry_of_job_id"
       )
       SELECT gen_random_uuid()::text, $1, $2, $3, $4, $5::"ExecutionJobType", $6, $7::jsonb,
              $8, $9, $10, $11, COALESCE($12::timestamptz, now()), $13, $14, $15
       WHERE ($16::int IS NULL OR (
               SELECT count(*) FROM "execution_jobs"
               WHERE "organization_id" IS NOT DISTINCT FROM $1 AND "status" IN ('QUEUED', 'RUNNING')
             ) < $16::int)
         AND ($17::int IS NULL OR (
               SELECT count(*) FROM "execution_jobs"
               WHERE "organization_id" IS NOT DISTINCT FROM $1 AND "type" = $5::"ExecutionJobType"
                 AND "status" IN ('QUEUED', 'RUNNING')
             ) < $17::int)
       ON CONFLICT ("organization_id", "idempotency_key") DO NOTHING
       RETURNING "id"`,
      [
        organizationId,
        input.productId ?? null,
        input.environmentId ?? null,
        input.testTargetId ?? null,
        input.type,
        input.priority ?? 0,
        JSON.stringify(input.payload ?? {}),
        input.sourceEntityType ?? null,
        input.sourceEntityId ?? null,
        Math.max(1, input.maxAttempts ?? 1),
        Math.max(1000, input.timeoutMs ?? 300_000),
        input.runAt ?? null,
        idempotencyKey,
        input.requestedByUserId ?? null,
        input.retryOfJobId ?? null,
        maxOrg,
        maxType,
      ],
    );
    if (!rows[0]) {
      if (idempotencyKey && organizationId) {
        const again = await this.getJob(
          (
            await this.db.query<{ id: string }>(
              `SELECT "id" FROM "execution_jobs" WHERE "organization_id" = $1 AND "idempotency_key" = $2`,
              [organizationId, idempotencyKey],
            )
          )[0]?.id ?? '',
        );
        if (again) return { job: again, created: false };
      }
      throw new QueueLimitError(
        'Too many executions are already queued or running. Wait for some to finish, or cancel one, and try again.',
      );
    }
    const job = await this.getJob((rows[0] as unknown as { id: string }).id);
    return { job: job as ExecutionJobRow, created: true };
  }

  async getJob(id: string, organizationId?: string | null): Promise<ExecutionJobRow | null> {
    if (!id) return null;
    const rows = await this.db.query<ExecutionJobRow>(
      `SELECT ${JOB_COLUMNS} FROM "execution_jobs" j
       WHERE j."id" = $1 AND ($2::text IS NULL OR j."organization_id" = $2)`,
      [id, organizationId ?? null],
    );
    return rows[0] ?? null;
  }

  /** Hand the next runnable job of one of the given types to a worker, or null. */
  async claim(workerId: string, types: ExecutionJobType[], leaseMs: number): Promise<ExecutionJobRow | null> {
    if (types.length === 0) return null;
    const rows = await this.db.query<ExecutionJobRow>(
      `WITH next AS (
         SELECT "id" FROM "execution_jobs"
         WHERE "status" = 'QUEUED' AND "run_at" <= now() AND "type" = ANY(string_to_array($2, ',')::"ExecutionJobType"[])
         ORDER BY "priority" DESC, "run_at" ASC, "created_at" ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE "execution_jobs" j SET
         "status" = 'RUNNING',
         "claimed_by" = $1,
         "attempts" = j."attempts" + 1,
         "started_at" = now(),
         "finished_at" = NULL,
         "heartbeat_at" = now(),
         "lease_expires_at" = now() + ($3::int * interval '1 millisecond'),
         "updated_at" = now()
       FROM next
       WHERE j."id" = next."id"
       RETURNING ${JOB_COLUMNS}`,
      [workerId, types.join(','), Math.max(1000, leaseMs)],
    );
    return rows[0] ?? null;
  }

  /**
   * Renew the lease. ok=false means the worker no longer owns the job (it was
   * swept, cancelled or finished) and must stop.
   */
  async heartbeat(
    jobId: string,
    workerId: string,
    leaseMs: number,
  ): Promise<{ ok: boolean; cancelRequested: boolean }> {
    const rows = await this.db.query<{ cancelRequested: boolean }>(
      `UPDATE "execution_jobs" SET
         "heartbeat_at" = now(),
         "lease_expires_at" = now() + ($3::int * interval '1 millisecond'),
         "updated_at" = now()
       WHERE "id" = $1 AND "claimed_by" = $2 AND "status" = 'RUNNING'
       RETURNING ("cancel_requested_at" IS NOT NULL) AS "cancelRequested"`,
      [jobId, workerId, Math.max(1000, leaseMs)],
    );
    return rows[0] ? { ok: true, cancelRequested: rows[0].cancelRequested } : { ok: false, cancelRequested: false };
  }

  /** Worker reports the outcome. Returns null when it no longer owns the job. */
  async complete(jobId: string, workerId: string, outcome: CompleteInput): Promise<ExecutionJobRow | null> {
    const rows = await this.db.query<ExecutionJobRow>(
      `UPDATE "execution_jobs" j SET
         "status" = CASE
           WHEN j."cancel_requested_at" IS NOT NULL THEN 'CANCELLED'::"ExecutionJobStatus"
           WHEN $3 = 'SUCCEEDED' THEN 'SUCCEEDED'::"ExecutionJobStatus"
           WHEN $5::boolean AND j."attempts" < j."max_attempts" THEN 'QUEUED'::"ExecutionJobStatus"
           ELSE 'FAILED'::"ExecutionJobStatus"
         END,
         "result" = $4::jsonb,
         "error_message" = $6,
         "run_at" = CASE
           WHEN j."cancel_requested_at" IS NULL AND $3 = 'FAILED' AND $5::boolean AND j."attempts" < j."max_attempts"
             THEN now() + (LEAST($7::int * power(2, j."attempts" - 1), $8::int) * interval '1 second')
           ELSE j."run_at" END,
         "finished_at" = CASE
           WHEN j."cancel_requested_at" IS NULL AND $3 = 'FAILED' AND $5::boolean AND j."attempts" < j."max_attempts"
             THEN NULL ELSE now() END,
         "claimed_by" = CASE
           WHEN j."cancel_requested_at" IS NULL AND $3 = 'FAILED' AND $5::boolean AND j."attempts" < j."max_attempts"
             THEN NULL ELSE j."claimed_by" END,
         "lease_expires_at" = NULL,
         "updated_at" = now()
       WHERE j."id" = $1 AND j."claimed_by" = $2 AND j."status" = 'RUNNING'
       RETURNING ${JOB_COLUMNS}`,
      [
        jobId,
        workerId,
        outcome.status,
        outcome.result === undefined || outcome.result === null ? null : JSON.stringify(outcome.result),
        outcome.retryable === true,
        outcome.errorMessage ?? null,
        BASE_BACKOFF_SECONDS,
        MAX_BACKOFF_SECONDS,
      ],
    );
    return rows[0] ?? null;
  }

  async requestCancel(
    jobId: string,
    userId: string | null,
    organizationId?: string | null,
  ): Promise<{ job: ExecutionJobRow | null; outcome: 'cancelled' | 'cancel_requested' | 'noop' }> {
    const cancelled = await this.db.query<ExecutionJobRow>(
      `UPDATE "execution_jobs" j SET
         "status" = 'CANCELLED', "cancel_requested_at" = now(), "cancel_requested_by_user_id" = $2,
         "finished_at" = now(), "error_message" = COALESCE(j."error_message", 'Cancelled before it started'),
         "updated_at" = now()
       WHERE j."id" = $1 AND j."status" = 'QUEUED' AND ($3::text IS NULL OR j."organization_id" = $3)
       RETURNING ${JOB_COLUMNS}`,
      [jobId, userId, organizationId ?? null],
    );
    if (cancelled[0]) return { job: cancelled[0], outcome: 'cancelled' };

    const requested = await this.db.query<ExecutionJobRow>(
      `UPDATE "execution_jobs" j SET
         "cancel_requested_at" = COALESCE(j."cancel_requested_at", now()),
         "cancel_requested_by_user_id" = COALESCE(j."cancel_requested_by_user_id", $2),
         "updated_at" = now()
       WHERE j."id" = $1 AND j."status" = 'RUNNING' AND ($3::text IS NULL OR j."organization_id" = $3)
       RETURNING ${JOB_COLUMNS}`,
      [jobId, userId, organizationId ?? null],
    );
    if (requested[0]) return { job: requested[0], outcome: 'cancel_requested' };
    return { job: await this.getJob(jobId, organizationId), outcome: 'noop' };
  }

  /** New QUEUED job copied from a finished one; the original is kept as history. */
  async retry(
    jobId: string,
    userId: string | null,
    organizationId?: string | null,
    limits: EnqueueLimits = {},
  ): Promise<ExecutionJobRow | null> {
    const original = await this.getJob(jobId, organizationId);
    if (!original || !RETRYABLE_SOURCE_STATUSES.includes(original.status)) return null;
    const { job } = await this.enqueue(
      {
        type: original.type,
        organizationId: original.organizationId,
        productId: original.productId,
        environmentId: original.environmentId,
        testTargetId: original.testTargetId,
        payload: original.payload,
        sourceEntityType: original.sourceEntityType,
        sourceEntityId: original.sourceEntityId,
        priority: original.priority,
        maxAttempts: original.maxAttempts,
        timeoutMs: original.timeoutMs,
        requestedByUserId: userId,
        retryOfJobId: original.id,
      },
      limits,
    );
    return job;
  }

  /** Recover from dead workers and stuck jobs. Safe to run from several processes. */
  async sweep(): Promise<SweepResult> {
    const timedOut = await this.db.query<{ id: string }>(
      `UPDATE "execution_jobs" j SET
         "status" = CASE WHEN j."cancel_requested_at" IS NOT NULL THEN 'CANCELLED' ELSE 'TIMED_OUT' END::"ExecutionJobStatus",
         "error_message" = CASE WHEN j."cancel_requested_at" IS NOT NULL THEN COALESCE(j."error_message", 'Cancelled')
                                ELSE 'Timed out after ' || (j."timeout_ms" / 1000) || ' seconds' END,
         "finished_at" = now(), "lease_expires_at" = NULL, "updated_at" = now()
       WHERE j."status" = 'RUNNING' AND j."started_at" + (j."timeout_ms" * interval '1 millisecond') < now()
       RETURNING j."id"`,
    );
    const cancelled = await this.db.query<{ id: string }>(
      `UPDATE "execution_jobs" j SET
         "status" = 'CANCELLED', "finished_at" = now(), "lease_expires_at" = NULL,
         "error_message" = COALESCE(j."error_message", 'Cancelled'), "updated_at" = now()
       WHERE j."status" = 'RUNNING' AND j."cancel_requested_at" IS NOT NULL AND j."lease_expires_at" < now()
       RETURNING j."id"`,
    );
    const requeued = await this.db.query<{ id: string }>(
      `UPDATE "execution_jobs" j SET
         "status" = 'QUEUED', "claimed_by" = NULL, "lease_expires_at" = NULL,
         "run_at" = now() + (LEAST($1::int * power(2, j."attempts" - 1), $2::int) * interval '1 second'),
         "error_message" = 'Worker stopped responding; the job was put back in the queue',
         "updated_at" = now()
       WHERE j."status" = 'RUNNING' AND j."lease_expires_at" < now() AND j."attempts" < j."max_attempts"
       RETURNING j."id"`,
      [BASE_BACKOFF_SECONDS, MAX_BACKOFF_SECONDS],
    );
    const failed = await this.db.query<{ id: string }>(
      `UPDATE "execution_jobs" j SET
         "status" = 'FAILED', "finished_at" = now(), "lease_expires_at" = NULL,
         "error_message" = 'Worker stopped responding (lease expired) and no attempts are left',
         "updated_at" = now()
       WHERE j."status" = 'RUNNING' AND j."lease_expires_at" < now() AND j."attempts" >= j."max_attempts"
       RETURNING j."id"`,
    );
    return {
      requeued: requeued.length,
      failed: failed.length,
      timedOut: timedOut.length,
      cancelled: cancelled.length,
    };
  }

  /** Append a log line; ignored unless the worker still owns the running job. */
  async appendLog(jobId: string, workerId: string, level: ExecutionLogLevel, message: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `INSERT INTO "execution_job_logs" ("id", "job_id", "level", "message")
       SELECT gen_random_uuid()::text, $1, $3::"ExecutionLogLevel", $4
       WHERE EXISTS (SELECT 1 FROM "execution_jobs" WHERE "id" = $1 AND "claimed_by" = $2 AND "status" = 'RUNNING')
       RETURNING "id"`,
      [jobId, workerId, level, message.length > MAX_LOG_MESSAGE ? `${message.slice(0, MAX_LOG_MESSAGE)}...(truncated)` : message],
    );
    return rows.length > 0;
  }

  /** Log line written by the platform itself (queued, cancelled, swept, ...). */
  async appendSystemLog(jobId: string, level: ExecutionLogLevel, message: string): Promise<void> {
    await this.db.query(
      `INSERT INTO "execution_job_logs" ("id", "job_id", "level", "message")
       VALUES (gen_random_uuid()::text, $1, $2::"ExecutionLogLevel", $3)`,
      [jobId, level, message.slice(0, MAX_LOG_MESSAGE)],
    );
  }

  async listLogs(
    jobId: string,
    options: { after?: Date | null; limit?: number } = {},
  ): Promise<Array<{ id: string; level: ExecutionLogLevel; message: string; createdAt: Date }>> {
    return this.db.query(
      `SELECT "id", "level"::text AS "level", "message", "created_at" AS "createdAt"
       FROM "execution_job_logs"
       WHERE "job_id" = $1 AND ($2::timestamptz IS NULL OR "created_at" > $2)
       ORDER BY "created_at" ASC, "id" ASC
       LIMIT $3`,
      [jobId, options.after ?? null, Math.min(Math.max(options.limit ?? 500, 1), 2000)],
    );
  }
}
