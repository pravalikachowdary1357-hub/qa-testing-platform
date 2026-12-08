# TestSphere execution platform – setup (Phase 0/1)

Environment variables (all new, all optional unless marked):

| Variable | Purpose | Default |
|---|---|---|
| TESTSPHERE_VAULT_KEYS | Credential-vault keys, `id:base64key[,id2:key2]`; first key encrypts. Generate with `node -e "console.log('k1:'+require('crypto').randomBytes(32).toString('base64'))"`. **Required to store credentials** | none |
| WORKER_SERVICE_TOKEN | Shared secret (>=32 chars) for the worker API. Unset = worker API closed | none |
| WORKER_GATEWAY_URL | (worker process) API base URL | none |
| TARGET_POLICY_MODE | `off` / `report` / `enforce` – verified-target rule for outbound tests | report |
| EXECUTION_MAX_ACTIVE_PER_ORG / _PER_TYPE | Queue limits | 50 / 25 |
| EVIDENCE_RETENTION_DAYS | Evidence retention | 90 |
| ALLOW_PRIVATE_TEST_TARGETS | Local testing only; ignored in production | unset |
| TRUST_PROXY | `off` if the API is not behind a proxy | on |
| EXECUTION_SWEEPER | `off` to disable dead-worker recovery in this API instance | on |

Run a worker: `npm run start:worker` (needs WORKER_SERVICE_TOKEN + WORKER_GATEWAY_URL; no DATABASE_URL).

WARNING: `npm run build` runs `prisma migrate deploy` against DATABASE_URL.
Use `npm run build:nomigrate` for a build that does not touch the database.
Rollback script (manual, review first): prisma/rollback/20261204_phase0_phase1_down.sql
