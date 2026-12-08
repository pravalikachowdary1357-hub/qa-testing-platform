-- Link existing result tables to the job that produced them so the
-- Execution Center, Test Case Reports and Defect Reports can follow a result
-- back to its run. Nullable: all existing rows stay as they are.

ALTER TABLE "performance_test_runs" ADD COLUMN "execution_job_id" TEXT;
CREATE INDEX "performance_test_runs_execution_job_id_idx" ON "performance_test_runs"("execution_job_id");
ALTER TABLE "performance_test_runs"
  ADD CONSTRAINT "performance_test_runs_execution_job_id_fkey"
  FOREIGN KEY ("execution_job_id") REFERENCES "execution_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "database_test_runs" ADD COLUMN "execution_job_id" TEXT;
CREATE INDEX "database_test_runs_execution_job_id_idx" ON "database_test_runs"("execution_job_id");
ALTER TABLE "database_test_runs"
  ADD CONSTRAINT "database_test_runs_execution_job_id_fkey"
  FOREIGN KEY ("execution_job_id") REFERENCES "execution_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
