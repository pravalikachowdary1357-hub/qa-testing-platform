-- TS-EXE-01 / TS-EXE-03 / TS-EXE-04: PostgreSQL-backed execution queue.
-- Workers claim rows with FOR UPDATE SKIP LOCKED and hold a lease that they
-- renew by heartbeat; a sweeper returns jobs whose lease expired.

CREATE TYPE "ExecutionJobType" AS ENUM ('API_TEST', 'API_TEST_BATCH', 'LOAD_TEST', 'DATABASE_TEST');
CREATE TYPE "ExecutionJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT');
CREATE TYPE "ExecutionLogLevel" AS ENUM ('DEBUG', 'INFO', 'WARN', 'ERROR');

CREATE TABLE "execution_jobs" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT,
  "product_id" TEXT,
  "environment_id" TEXT,
  "test_target_id" TEXT,
  "type" "ExecutionJobType" NOT NULL,
  "status" "ExecutionJobStatus" NOT NULL DEFAULT 'QUEUED',
  "priority" INTEGER NOT NULL DEFAULT 0,
  -- what to run; never contains secrets (credentials are resolved by the
  -- worker gateway at run time from vault references)
  "payload" JSONB NOT NULL DEFAULT '{}',
  "result" JSONB,
  "error_message" TEXT,
  -- the entity this run belongs to, for example ApiTestRequest / PerformanceTest
  "source_entity_type" TEXT,
  "source_entity_id" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 1,
  "timeout_ms" INTEGER NOT NULL DEFAULT 300000,
  "run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimed_by" TEXT,
  "heartbeat_at" TIMESTAMPTZ(3),
  "lease_expires_at" TIMESTAMPTZ(3),
  "started_at" TIMESTAMPTZ(3),
  "finished_at" TIMESTAMPTZ(3),
  "cancel_requested_at" TIMESTAMPTZ(3),
  "cancel_requested_by_user_id" TEXT,
  "retry_of_job_id" TEXT,
  "idempotency_key" TEXT,
  "requested_by_user_id" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "execution_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "execution_jobs_attempts_check" CHECK ("attempts" >= 0 AND "max_attempts" >= 1),
  CONSTRAINT "execution_jobs_timeout_check" CHECK ("timeout_ms" > 0)
);

-- claim order: oldest runnable job of the highest priority
CREATE INDEX "execution_jobs_status_run_at_priority_idx" ON "execution_jobs"("status", "run_at", "priority");
CREATE INDEX "execution_jobs_organization_id_status_created_at_idx" ON "execution_jobs"("organization_id", "status", "created_at");
CREATE INDEX "execution_jobs_status_lease_expires_at_idx" ON "execution_jobs"("status", "lease_expires_at");
CREATE INDEX "execution_jobs_source_entity_type_source_entity_id_idx" ON "execution_jobs"("source_entity_type", "source_entity_id");
CREATE INDEX "execution_jobs_retry_of_job_id_idx" ON "execution_jobs"("retry_of_job_id");
-- NULL organisations and NULL keys never collide, so unscoped users still work.
CREATE UNIQUE INDEX "execution_jobs_organization_id_idempotency_key_key"
  ON "execution_jobs"("organization_id", "idempotency_key");

ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_environment_id_fkey"
  FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_test_target_id_fkey"
  FOREIGN KEY ("test_target_id") REFERENCES "test_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_retry_of_job_id_fkey"
  FOREIGN KEY ("retry_of_job_id") REFERENCES "execution_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_requested_by_user_id_fkey"
  FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "execution_jobs"
  ADD CONSTRAINT "execution_jobs_cancel_requested_by_user_id_fkey"
  FOREIGN KEY ("cancel_requested_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "execution_job_logs" (
  "id" TEXT NOT NULL,
  "job_id" TEXT NOT NULL,
  "level" "ExecutionLogLevel" NOT NULL DEFAULT 'INFO',
  "message" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "execution_job_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "execution_job_logs_job_id_created_at_idx" ON "execution_job_logs"("job_id", "created_at");
ALTER TABLE "execution_job_logs"
  ADD CONSTRAINT "execution_job_logs_job_id_fkey"
  FOREIGN KEY ("job_id") REFERENCES "execution_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
