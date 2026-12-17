# TestSphere — Full Product and Project Summary (handoff)

Written: 17 Dec 2026. Owner: Praveen (QMICS Solutions). Purpose: let a new Claude account or session continue the work with no lost context. No passwords, keys or connection strings are in this file, and none should ever be added.

---

## 1. What TestSphere is

A full Software Test Management System that is being turned into an integrated web-testing platform ("Workflow 2", an 18-step Product Pipeline). The manager chose Workflow 2. Workflow 1 (the original manual test management flow) must stay undisturbed.

**Stack**
- Backend: NestJS 11, Prisma 7.9.1, PostgreSQL
- Frontend: React 19, Vite, MUI
- Repo: `C:\Users\cool\OneDrive\qa-testing-platform` (GitHub: pravalikachowdary1357-hub/qa-testing-platform, branch `main`)
- Frontend (live): https://frontend-taupe-psi-95.vercel.app (deploy with `vercel --prod` from `frontend`; if "Not authorized", run `vercel whoami` and retry)
- Backend (live): backend-nu-peach-99.vercel.app, Vercel project "backend" (team qmics2), Root Directory `backend`. A push to `main` auto-deploys and runs `prisma migrate deploy`.
- Database: Prisma Postgres "QmicsTSphere", free plan, us-east-1, no automatic backups.
- Worker: runs on Praveen's PC, not in the cloud: `powershell -ExecutionPolicy Bypass -File scripts\run-live-worker.ps1 -Browser` from `backend`. Jobs only run while that window is open. Job types: API_TEST, LOAD_TEST, DATABASE_TEST, BROWSER_TEST. It uses a PostgreSQL job queue.

**Switches (feature flags)**
- `WORKFLOW2_ENABLED` / `VITE_WORKFLOW2_ENABLED` — both on.
- `MFA_ENABLED` — backend env var, now set to `true` in Vercel Production (see section 4).
- `AUTO_DEFECTS_FROM_EXECUTIONS` — stays off.
- Target policy stays in REPORT mode.

---

## 2. Modules and features (all live)

Requirements, Test Scenarios, Test Cases, Test Data, Environments, Test Targets, Execution Center, Test Execution (manual), Defects, Releases, UAT cycles, Test Plans (with completion sign-off), Automation records, API Testing, Performance (load) Testing, Security Testing (findings can be Accepted), Database Testing, Browser checks, Auto-scan ("Check all pages found": page speed and security-header check, plus an "Auto-scan report"), Reports, Release Quality, Product Pipeline, Settings (Profile, sessions, roles), audit logs, notifications, AI suggestions button (currently OFF).

**Product Pipeline (Workflow 2)**: 18 steps per product. Logic read from code:
- Retesting = a retried queue job (`retryOfJobId`) that succeeded.
- Database step = a saved Database test with `lastRunStatus` PASSED.
- Security counts open findings; an Accepted finding clears "needs attention".
- Test plan needs the completion sign-off.
- Execution Center shows "No failed runs" once failures are retried.
- The Product Pipeline page is not accessible to the Tester role. Use Test Manager.

**Reports**: 12 tabs (Overview, Test Execution, Test Case Status, Requirement Coverage, Traceability, Defects, Automation, API Testing, Performance, Security, UAT, Release Quality). Exports: CSV and QMICS Excel (.xlsx). The test-plan summary report has Print / Save as PDF. Not built: a separate Browser report tab, and one consolidated Product Quality Report. The Auto-scan report has no export.

**Database test mechanism**: the worker reads the env var `DB_TEST_<NAME>_URL` from its own environment. The UI takes only the connection name, one read-only SELECT/WITH query, and an assertion (ROW_COUNT_EQUALS / AT_LEAST / AT_MOST / FIRST_VALUE_EQUALS). The query runs in a READ ONLY transaction, 10 s timeout, 10000 row cap.

**Test types**: system-run = API, load, browser/auto-scan/headers, DB SELECT. Manual-recorded = manual, automation records, security, UAT.

---

## 3. Live demo product

`SAMPLE - Password Reset Demo` (key SPR, org Qmics, staging). All demo records are labelled "SAMPLE" so they can be deleted later. **Ask before deleting anything.** The pipeline stands at **94% (17/18)**. Only **Database** is open. To finish it, Praveen must create a safe separate test DB (never production), set the Windows env var `DB_TEST_SAMPLEDEMO_URL` himself, restart the worker, then a test "SAMPLE - Database connection check" (connection `SAMPLEDEMO`, `SELECT 1`, first value equals 1) is created and run. Or skip it and leave the demo at 17/18.

---

## 4. Work done in the latest stage: MFA (two-step sign-in)

**Design**: TOTP (RFC 6238, SHA1, 6 digits, 30 s, ±1 step), built with Node `crypto`, no new packages. Secret encrypted with the existing vault key (`TESTSPHERE_VAULT_KEYS`, AES-256-GCM). 8 one-time backup codes stored only as SHA-256 hashes. A stateless HMAC challenge token (5 min) joins the password step and the code step. Replay protection through `mfaLastStep`. Lock after 5 wrong codes for 5 minutes. Login returns `{mfaRequired:true, mfaToken}` when a user is enrolled and the switch is on. Each user opts in; there is no admin "require MFA" setting yet. No QR code (the setup key is typed manually). No SMS (paid).

**Backend files** (new): `src/auth/mfa/totp.util.ts`, `mfa-token.util.ts`, `mfa.service.ts`, `totp.util.spec.ts` (11 tests), `mfa.service.spec.ts` (9 tests), `src/auth/dto/mfa.dto.ts`, migration `prisma/migrations/20261217120000_add_user_mfa/migration.sql` (6 nullable/defaulted columns on `users`), rollback `prisma/rollback/20261217_user_mfa_down.sql`. Modified: `schema.prisma`, `auth.service.ts`, `auth.controller.ts`, `auth.module.ts`. New endpoints: `POST auth/mfa/verify` (public), `GET auth/mfa/status`, `POST auth/mfa/setup`, `POST auth/mfa/enable`, `POST auth/mfa/disable`.

**Frontend**: new `components/settings/MfaSection.tsx` (Profile tab, "Two-Step Sign-In"); modified `LoginPage.tsx`, `AuthContext.tsx`, `api/auth.ts`, `api/client.ts`, `types/auth.ts`, `ProfileTab.tsx`.

**Status on 17 Dec 2026**
- Local checks passed: backend `tsc` clean, `npx jest src/auth` = 20 passed, frontend `npx tsc -b` clean. (Needed `npx prisma generate` first.)
- Live database backed up before the push (58 tables, saved under `C:\Users\cool\.testsphere\backups\2026-12-17T11-32-35-843Z`). Temporary Prisma keys were created and should be deleted; the two permanent keys must stay.
- Committed and pushed as `8c7b97d` ("Add optional two-step sign-in (MFA), off by default"). Backend deployment Ready on Vercel; the migration ran in that build.
- Frontend deployed with `vercel --prod`. Tester login works; Profile shows the Two-Step Sign-In section.
- `MFA_ENABLED=true` was added in the Vercel backend project, and Tester enrolled successfully with an authenticator app (backup codes saved on paper by Praveen).
- **Current state: MFA is deployed but switched OFF.** Praveen's friends need to sign in for checking, so `MFA_ENABLED` was set back to `false` and the backend redeployed (17 Dec 2026). Confirmed: Tester signs in with a password only, no code step. Tester's enrolment data stays saved and works again if the switch goes back to `true`.
- The full wrong-code / correct-code / backup-code sign-in checks were not completed before the switch was turned off. Do them before turning MFA back on for real users.
- To turn on later: set `MFA_ENABLED=true` (Vercel backend, Production), redeploy, test with Tester first, then Test Manager, then the System Administrator (each saving 8 backup codes first).
- Not verified: behaviour against real Prisma types in a cloud run was done with a stub only; the live enrolment flow is being tested now.

**Rollback**: set `MFA_ENABLED=false` in Vercel and redeploy (instant off). Run the SQL rollback file only after the switch is off. For a locked-out account, ask Claude for a safe single-user MFA reset script (needs Praveen's yes before running).

---

## 5. Uncommitted local work (not yet in git)

These changes were deployed or used locally earlier but are not committed. Commit them separately from MFA:
- Modified: `backend/src/execution/executors/browser-check.executor.ts`, `backend/src/worker/worker-runner.ts`, `frontend/src/components/layout/Sidebar.tsx`, `ProductFormDialog.tsx`, `TestDataFormDialog.tsx`, `ExecutionCenterPage.tsx`, `ProductPipelinePage.tsx`
- Untracked: `TESTSPHERE_HANDOFF.md`, `backend/scripts/backup-live-db.cjs`, `backend/scripts/run-live-worker.ps1`, `backend/src/execution/executors/security-headers.ts` and `.spec.ts`
- Also: untrack `backend/verify-logs/*`.

---

## 6. Roadmap (build one by one, each behind its own switch, local first)

1. **MFA** — built and deployed, currently switched OFF (see section 4). Re-test and enable later.
2. **Electronic signatures** — next.
3. **SSO**.
4. **GitHub connector**, then **Jira**, then CI/CD.
5. Optional: Browser report tab and a consolidated Product Quality Report (not requested yet).

Working mode agreed: **local build, ask before deploy**. Deploys and DB migrations need Praveen's explicit yes.

---

## 7. Still open

- One-week watch of the live system (~17 Dec), weekly backup (`node scripts\backup-live-db.cjs` from `backend`, temporary Prisma key created and deleted afterwards).
- Delete the temporary `console-connection-string` keys dated 12/17/2026 in Prisma console → QmicsTSphere → Connection strings (keep `Prisma Postgres API Key` and `env-dashboard-prismaPostgres-api-key`).
- Praveen's security cleanup: an exposed Vercel token, the Neon password, admin/demo passwords.
- On the Test Manager role, untick "Delete and fully manage uat" and consider reverting Execute/record.
- Update the project doc `claude/testsphere-live-rollout-status.md` and `TESTSPHERE_HANDOFF.md` (18-step pipeline, Auto-scan, security-header report, MFA).
- Optional Database step for the SAMPLE demo (section 3).
- Vercel suggests enabling 2FA on Praveen's Vercel account (free, his choice).
- After the demo, list all SAMPLE records and ask before deleting.

---

## 8. Standing rules for any Claude working on this

**Security and privacy**
- No credentials, secrets or connection strings in chat or in the frontend. Never type passwords. Never approve prompts for the user. Never sign out the user's sessions. Role switches are done only by the user.
- Worker token and DB connection string are never shared. Never enter a connection string; the Database test needs a safe separate test DB, never production.
- Do not read `.env*` files in `backend` (`.env`, `.env.live`, `.env.local`, `.env.production.local`).
- Do not put `C:\Users\cool\.testsphere` (backups) in OneDrive, email or chat.
- The Prisma console shows a full connection string once, and the user pastes it only into the hidden PowerShell prompt of the backup script. Ask the user not to send screenshots of that window.

**Safe operations**
- No paid services (S3 skipped; never click Upgrade on Prisma or "Backups"/"Point in time").
- Do not run `npm audit fix`.
- Never run `npm run build` in `backend` (it runs `prisma migrate deploy`). Use `npx nest build`.
- Confirm before any live-data change. Do not delete anything unless asked. Do not change role permissions.
- Workflow 2 and each new feature must be switchable and removable.

**Style**
- Simple English, minimal steps, one PowerShell window.
- The device bridge can only stage, commit and list files (no shell). OneDrive once silently reverted a commit, so verify after committing.

---

## 9. Useful commands

```
# Checks (backend folder)
npx prisma generate
npx tsc -p tsconfig.json --noEmit
npx jest src/auth

# Checks (frontend folder)
npx tsc -b

# Live backup (backend folder)
node scripts\backup-live-db.cjs

# Deploy frontend (frontend folder)
vercel --prod

# Worker (backend folder)
powershell -ExecutionPolicy Bypass -File scripts\run-live-worker.ps1 -Browser
```

---

## 10. How to resume in a new Claude account

1. Give the new Claude this file and `TESTSPHERE_HANDOFF.md` from the repo (the latter predates the 18-step pipeline, Auto-scan and MFA).
2. Tell it the current step: "MFA is built and switched off. Start electronic signatures next, local build, ask before deploy."
3. Project docs and memory in the old Claude account do not move automatically. The six project docs (live rollout status, phase 0/1 status, sample run results, 403 bug fixes, development blueprint, system administrator status) should be downloaded or copied across if still needed.
4. Repeat section 8 to the new Claude at the start, since it has no memory of the earlier rules.
