-- Database testing: read-only SQL checks with pass/fail history, plus the
-- database_testing:* permissions and their role grants. Idempotent grants.

CREATE TYPE "DatabaseAssertionType" AS ENUM ('ROW_COUNT_EQUALS', 'ROW_COUNT_AT_LEAST', 'ROW_COUNT_AT_MOST', 'FIRST_VALUE_EQUALS');
CREATE TYPE "DatabaseRunStatus" AS ENUM ('PASSED', 'FAILED', 'ERROR');

CREATE TABLE "database_tests" (
  "id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "environment_id" TEXT,
  "release_id" TEXT,
  "test_case_id" TEXT,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "connection_key" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "assertion_type" "DatabaseAssertionType" NOT NULL,
  "expected_value" TEXT,
  "last_run_status" "DatabaseRunStatus",
  "last_run_at" TIMESTAMP(3),
  "last_run_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "database_tests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "database_test_runs" (
  "id" TEXT NOT NULL,
  "database_test_id" TEXT NOT NULL,
  "status" "DatabaseRunStatus" NOT NULL,
  "started_at" TIMESTAMP(3) NOT NULL,
  "finished_at" TIMESTAMP(3),
  "duration_ms" INTEGER,
  "row_count" INTEGER,
  "message" TEXT,
  CONSTRAINT "database_test_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "database_tests_product_id_idx" ON "database_tests"("product_id");
CREATE INDEX "database_tests_environment_id_idx" ON "database_tests"("environment_id");
CREATE INDEX "database_tests_release_id_idx" ON "database_tests"("release_id");
CREATE INDEX "database_tests_test_case_id_idx" ON "database_tests"("test_case_id");
CREATE INDEX "database_test_runs_database_test_id_idx" ON "database_test_runs"("database_test_id");

ALTER TABLE "database_tests" ADD CONSTRAINT "database_tests_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "database_tests" ADD CONSTRAINT "database_tests_environment_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "database_tests" ADD CONSTRAINT "database_tests_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "database_tests" ADD CONSTRAINT "database_tests_test_case_id_fkey" FOREIGN KEY ("test_case_id") REFERENCES "test_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "database_test_runs" ADD CONSTRAINT "database_test_runs_database_test_id_fkey" FOREIGN KEY ("database_test_id") REFERENCES "database_tests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permissions
INSERT INTO "permissions" ("id", "key", "resource", "action", "description", "created_at")
VALUES
  (gen_random_uuid()::text, 'database_testing:read',    'database_testing', 'read',    'View database testing', now()),
  (gen_random_uuid()::text, 'database_testing:write',   'database_testing', 'write',   'Create and edit database testing', now()),
  (gen_random_uuid()::text, 'database_testing:execute', 'database_testing', 'execute', 'Execute/record results for database testing', now()),
  (gen_random_uuid()::text, 'database_testing:manage',  'database_testing', 'manage',  'Delete and fully manage database testing', now())
ON CONFLICT ("key") DO NOTHING;

-- Grants: Test Manager (all four), Test Lead (read), Tester and Database Test Engineer (read/write/execute),
-- Product Owner and Developer (read).
INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT gen_random_uuid()::text, r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" LIKE 'database_testing:%'
WHERE r."name" = 'Test Manager'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT gen_random_uuid()::text, r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" IN ('database_testing:read', 'database_testing:write', 'database_testing:execute')
WHERE r."name" IN ('Tester', 'Database Test Engineer')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT gen_random_uuid()::text, r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'database_testing:read'
WHERE r."name" IN ('Test Lead', 'Product Owner', 'Developer')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
