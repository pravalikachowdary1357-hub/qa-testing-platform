> **Update 17 Dec 2026:** this file is older. The current state (18-step pipeline, Auto-scan, security-header report, MFA built and switched off, next step electronic signatures) is in `TESTSPHERE_FULL_SUMMARY.md` in this folder. Read that file first.

# TestSphere – full handoff summary (13 Dec 2026)

Give this file plus the code folder to the new Claude chat. No secrets are in it.

## 1. What the product is
TestSphere (QMICS Solutions): a software test management platform.
- Backend: NestJS 11 + Prisma 7.9.1 + PostgreSQL. Frontend: React 19 + Vite + MUI.
- Repo folder: `C:\Users\cool\OneDrive\qa-testing-platform` (folders `backend`, `frontend`).
- Roles: System Administrator, Test Manager, Test Lead, Tester, Developer, UAT Coordinator, Product Owner.
- Modules: requirements, scenarios, test cases, plans, executions, API testing, performance (real load test), security (manual), automation (manual), defects, UAT, releases, traceability, reports, settings, audit log, notifications, AI assistant.

## 2. Workflow 2 (the integrated web-testing flow, chosen by the manager)
Requirements -> Test cases -> Target registration -> Security check -> Run -> Job queue -> Worker -> Logs/evidence -> Execution Center (Retry/Cancel) -> Defect report -> Retesting -> UAT -> Release.
- Job queue is PostgreSQL (SKIP LOCKED, lease/heartbeat, sweeper). Job types: API_TEST, LOAD_TEST, DATABASE_TEST, BROWSER_TEST. Evidence stored in the DB.
- Worker runs on the user's PC (PowerShell): `powershell -ExecutionPolicy Bypass -File scripts\run-live-worker.ps1 -Browser` from `backend`. It reads its token from `%USERPROFILE%\.testsphere\live-secrets.txt` (never share that folder).
- Browser checks use Playwright (installed locally: `npm install --no-save playwright`, `npx playwright install chromium`). Worker runs the built copy (`dist/`), so after worker code changes run `npx nest build` and restart.
- Target policy modes: off / report (current) / enforce. Stays in REPORT.
- Switches: backend `WORKFLOW2_ENABLED=true`, frontend `VITE_WORKFLOW2_ENABLED=true` (both on). Undo: set both off and redeploy. `AUTO_DEFECTS_FROM_EXECUTIONS` and `EVIDENCE_RETENTION_DAYS` are off.
- Workflow 1 (original flow) must stay undisturbed; Workflow 2 must stay switchable/removable.
- Product Pipeline page shows 18 steps with Workflow 2 stages (commit f565836).

## 3. Live setup
- Vercel team `qmics2` (Hobby), login pravalikachowdary1357-6612 (GitHub pravalikachowdary1357-hub).
- Backend project `backend`, domain backend-nu-peach-99.vercel.app. Git-connected: every push to main auto-deploys and runs `prisma migrate deploy`. Root Directory is `backend`, so do NOT run `vercel --prod` inside backend; redeploy with an empty git commit + push.
- Frontend project `frontend`, domain frontend-taupe-psi-95.vercel.app. NOT git-connected: from the `frontend` folder run `vercel --prod`. If "Not authorized": run `vercel whoami` (should be pravalikachowdary1357-6612) and retry.
- Extra copies in team qmics6 are not live (can be deleted).
- Database: Prisma Postgres `QmicsTSphere` (free plan): NO automatic backups, NO point-in-time recovery.
- Own backup: `backend\scripts\backup-live-db.cjs` (read-only JSON export to `%USERPROFILE%\.testsphere\backups\<date>\`). Needs a temporary Prisma key (Dashboard > Connect); delete it afterwards. Never delete the two permanent keys (`Prisma Postgres API Key`, `env-dashboard-prismaPostgres-api-key`). First backup 9 Dec: 58 tables. Rewritten input handling not yet re-run.
- Users need an Organization assigned (Settings > Users > Edit) before registering targets.

## 4. Proven live (9-10 Dec 2026)
Rollout steps 1-8 done. Target `frontend-taupe-psi-95.vercel.app` registered and verified. 3 API tests + 4 browser checks all Succeeded (page discovery found 3 pages, 0 blocked requests). Audit log verified as admin. Worker-triggered recovery sweep works (Vercel Hobby only allows daily cron).

## 5. Checks last run
Backend `npx tsc -p tsconfig.json --noEmit` clean; `npx jest src/execution src/worker` 74 passed; `npx jest src/product-pipeline` 7 passed; frontend `npx tsc -b` clean (also after the 13 Dec UI fixes).

## 6. Done on 13 Dec
- TestDataFormDialog: clearer helper text under Test Case dropdown.
- ProductFormDialog: edit mode no longer shows an empty Organization dropdown when the list cannot be loaded.
- These two are type-checked but NOT yet deployed (frontend `vercel --prod` failed with "Not authorized"; retry after `vercel whoami`).

## 7. What is left
Workflow 2: watch for a week (to ~17 Dec; check Execution Center and Audit Log), weekly backup. Optional: auto-defects, delete qmics6 copies, untrack `backend/verify-logs/*` and `verify-result.txt`, run worker on a server, S3 evidence (paid, skipped), show Product Pipeline as one 15-step workflow without the "Workflow 2" label, confirm the "no assertions set" log wording after a worker rebuild.
Platform: SSO/MFA, GitHub/Jira/CI-CD connectors, electronic signatures, real automation script runs and security scans, disaster recovery, Tester role live check, "Submit for review" button on Draft test cases.
Security cleanup (user only): delete the exposed Vercel token, reset the Neon DB password, change admin/demo passwords, delete SAMPLE records when no longer needed.

## 8. Rules to keep
- No paid services (do not click Upgrade on Prisma).
- No credentials, tokens or connection strings in chat or in the frontend. Never type passwords or approve prompts for the user.
- Confirm before any live-data change. Do not run `npm audit fix`.
- Do not put `C:\Users\cool\.testsphere` in OneDrive, email or chat.
- User style: simple English, minimal steps, one PowerShell window.
- `npm run build` runs `prisma migrate deploy` on DATABASE_URL: use `npx nest build`.
- Windows PowerShell 5.1: run local scripts with `.\`; Ctrl+C in the worker window asks "Terminate batch job (Y/N)?" - answer Y.
- Cosmetic: Claude app's built-in browser scrolls jerkily; use Edge or Firefox.
