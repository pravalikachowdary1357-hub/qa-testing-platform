-- ROLLBACK for the Phase 0/1 migrations (20261204100000 .. 20261204110300).
-- NOT run automatically and NOT a Prisma migration. Review before use: it
-- deletes the new tables (targets, vault entries, execution jobs, logs and
-- evidence) and the columns that link existing tables to them. Existing
-- TestSphere data in older tables is kept. Take a backup first.
-- After running it, also delete the 8 migration rows from "_prisma_migrations"
-- (names starting 20261204) so `prisma migrate deploy` can re-apply them later.
BEGIN;

ALTER TABLE "performance_test_runs" DROP COLUMN IF EXISTS "execution_job_id";
ALTER TABLE "database_test_runs"   DROP COLUMN IF EXISTS "execution_job_id";
ALTER TABLE "environments"         DROP COLUMN IF EXISTS "test_target_id";

DROP TABLE IF EXISTS "execution_evidence";
DROP TABLE IF EXISTS "execution_job_logs";
DROP TABLE IF EXISTS "execution_jobs";
DROP TABLE IF EXISTS "credential_vault_entries";
DROP TABLE IF EXISTS "test_targets";

DROP TYPE IF EXISTS "EvidenceKind";
DROP TYPE IF EXISTS "ExecutionLogLevel";
DROP TYPE IF EXISTS "ExecutionJobStatus";
DROP TYPE IF EXISTS "ExecutionJobType";
DROP TYPE IF EXISTS "CredentialKind";
DROP TYPE IF EXISTS "TargetVerificationMethod";
DROP TYPE IF EXISTS "TestTargetStatus";

ALTER TABLE "audit_logs" DROP COLUMN IF EXISTS "organization_id";

DELETE FROM "role_permissions" WHERE "permission_id" IN (
  SELECT "id" FROM "permissions" WHERE "key" IN
  ('targets:read','targets:write','targets:manage','credentials:read','credentials:manage',
   'executions:read','executions:execute','executions:manage','evidence:read'));
DELETE FROM "permissions" WHERE "key" IN
  ('targets:read','targets:write','targets:manage','credentials:read','credentials:manage',
   'executions:read','executions:execute','executions:manage','evidence:read');

COMMIT;
