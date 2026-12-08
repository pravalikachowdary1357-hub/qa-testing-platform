-- TS-EXE-08: a new kind of queued job, the browser check (Playwright, run by a worker).
-- Additive only: it adds one value to an existing list. Nothing is changed or removed.
ALTER TYPE "ExecutionJobType" ADD VALUE IF NOT EXISTS 'BROWSER_TEST';
