# Workflow 2: safe production rollout checklist

Nothing on this list has been done. It is a plan to follow, step by step, only when you decide to go live.
Workflow 1 keeps working at every step, and every step can be undone by switching Workflow 2 off.

## Before anything

- [ ] Run `scripts\run-verify-all.ps1` locally: all checks pass, and `node scripts\workflow2-progress.cjs` shows every part DONE except this rollout.
- [ ] Take a database backup (Supabase/your host: a backup or point-in-time restore point).
- [ ] Decide who will have the new permissions (executions, automation, evidence). Test Manager and Tester roles only; Developer stays denied.

## 1. Database (the only step that changes data)

- [ ] Apply the pending migrations to the production database once: `npx prisma migrate deploy` (with the production `DATABASE_URL`). They only add tables, columns and a job type; nothing is removed.
- [ ] Confirm `npx prisma migrate status` says the database is up to date.

## 2. Backend, with Workflow 2 still OFF

- [ ] Deploy the backend. Leave `WORKFLOW2_ENABLED` unset.
- [ ] Check the existing site works exactly as before. The Workflow 2 routes answer 404, which is expected while it is off.

## 3. Settings, in this order (all in the backend host's environment)

- [ ] `TESTSPHERE_VAULT_KEYS` : a NEW random key for production (never the local test key).
- [ ] `WORKER_SERVICE_TOKEN` : a NEW long random token (at least 32 characters).
- [ ] Leave the target policy in report mode (default) for the first week. Do not set `ALLOW_PRIVATE_TEST_TARGETS`.
- [ ] Leave `AUTO_DEFECTS_FROM_EXECUTIONS` off until you have seen real runs.
- [ ] Optional: `EVIDENCE_RETENTION_DAYS=30` to delete stored evidence after 30 days (off by default).
- [ ] Set `WORKFLOW2_ENABLED=true` and redeploy the backend.
- [ ] Set `VITE_WORKFLOW2_ENABLED=true` on the frontend host and redeploy the frontend.

## 4. Worker

- [ ] Start ONE worker on a computer you control: `WORKER_GATEWAY_URL` = the production API, the same `WORKER_SERVICE_TOKEN`, and `WORKER_JOB_TYPES=API_TEST,LOAD_TEST,DATABASE_TEST` (add `BROWSER_TEST` only on a computer that has Playwright installed).
- [ ] Database tests: set `DB_TEST_<KEY>_URL` on the worker computer only, pointing at a read-only account.

## 5. Try it small

- [ ] Register one test target you own, verify it, run one API test, one browser check. Look at the log and evidence.
- [ ] Watch the audit log for the target-policy report entries for a week before considering enforce mode.

## Undo

- Set `WORKFLOW2_ENABLED=false` (and the frontend switch to false) and redeploy: Workflow 2 disappears, Workflow 1 is untouched.
- Stop the worker. Queued jobs simply wait.
