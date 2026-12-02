-- Extra pass/fail checks for API tests (response time, body text, JSON values, headers).
-- Additive and idempotent: two nullable columns, no data is changed.
ALTER TABLE "api_test_requests" ADD COLUMN IF NOT EXISTS "assertions" JSONB;
ALTER TABLE "api_test_executions" ADD COLUMN IF NOT EXISTS "assertion_results" JSONB;
