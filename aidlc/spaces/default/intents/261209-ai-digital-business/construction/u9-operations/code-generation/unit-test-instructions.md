# Unit Test Instructions — u9-operations

> Review copy: this file is committed and pushed on branch `u9-operations` under `aidlc/spaces/default/intents/261209-ai-digital-business/construction/u9-operations/code-generation/` alongside `code-generation-plan.md` for end-to-end review on GitHub.

## Framework and environment

- Vitest 3 (`npx vitest run`), Node.js >= 22, existing `vitest.config.ts` (node environment, one fork, 30 s test timeout, thresholds lines/statements/functions 80 and branches 75) and in-process PGlite (`@electric-sql/pglite`) through existing `tests/setup.ts` (`openTestDb`, `closeTestDb`, `freshDb`, `clearU2Tables`, fixture helpers). No new test framework or npm dependency.
- Existing U1–U7 modules are used for real integration behavior (U1 `appendAudit`/audit table, U1 sessions/`owner_session` for restore clearing, U2 jobs store for queue readiness, existing migrations `drizzle/0000`–`0013`). No new table or migration is created by U9.
- Live external calls are never made in unit tests: provider/GitHub/Artifact/DB/network seams are injected or stubbed; `global.fetch` spies throw/record for any unexpected call; filesystem adapters use temporary directories under `C:\Users\Administrator\AppData\Local\Temp\opencode` (or OS temp); fake keys/tokens are clearly planted values (`sk_test_U9_PLANT...`, `buyer-fixture-u9@example.invalid`, fake 32-byte hex/base64 `BACKUP_ENCRYPTION_KEY`, fake `RESTORE_OWNER_TOKEN`). No real secrets in tests, fixtures, logs, artifacts, issues or screenshots.
- Test-after posture (team contract, Standard strategy): implement each layer, then write and run that layer's tests; existing legacy/frozen tests must remain green. No test written to always pass; every test asserts behavior or arithmetic with named cases.
- Coverage floors: project-wide lines/statements/functions 80 and branches 75 live in `vitest.config.ts` and are unchanged. A unit-scoped run below does not judge project-wide coverage because it excludes other units' tests; Build and Test runs the full suite/coverage and must keep the thresholds. U9 tests target >=80% line coverage across `src/foundation/operations/**`, `scripts/ops-*.mjs`, `src/app/api/ready/route.ts` and the additive `/api/health` timeout, `src/middleware.ts` PUBLIC_API entry, and U9 workflow/doc contract checks.

## Exact unit-scoped commands

Run commands from the workspace root exactly as written.

Primary unit/integration command (run after each step and before review):

```bash
npx vitest run tests/ops tests/api/ready.test.ts tests/api/health-timeout.test.ts
```

Frozen legacy health test must remain unchanged and green (run separately or alongside):

```bash
npx vitest run tests/api/health.test.ts
```

Layer commands as written during test-after cycles:

```bash
npx vitest run tests/ops/audit.test.ts
npx vitest run tests/ops/crypto.test.ts
npx vitest run tests/ops/storage.test.ts
npx vitest run tests/ops/exporter.test.ts
npx vitest run tests/ops/c15-contract.test.ts
npx vitest run tests/ops/backup.test.ts
npx vitest run tests/ops/restore.test.ts
npx vitest run tests/ops/drill.test.ts
npx vitest run tests/ops/backup-watch.test.ts
npx vitest run tests/ops/monitor.test.ts
npx vitest run tests/ops/scripts-cli.test.ts
npx vitest run tests/ops/ci-contract.test.ts
npx vitest run tests/ops/log-shape.test.ts
npx vitest run tests/ops/integration.test.ts
npx vitest run tests/api/ready.test.ts tests/api/health-timeout.test.ts tests/api/health.test.ts
```

Typecheck/lint/build verification before completing the stage:

```bash
npm run typecheck
npm run lint
npm run build
```

Full project gate (owned by Build and Test/unit checkpoint; runs all units, Playwright console/legacy specs, coverage floor, build, console budget, timing):

```bash
npm run ci
```

Note: this unit does not modify `.github/workflows/ci.yml`, `package.json` `ci` script, `tests/api/health.test.ts`, or any existing migration; `npm run ci` is expected to remain green unchanged apart from additive U9 tests being picked up by Vitest.

## Test files and scope (Standard strategy, 5-8 per component plus integration)

| File | Covers |
|---|---|
| `tests/ops/audit.test.ts` | Exact C2 `ops.backup_completed/failed`, `ops.restore_completed/failed`, `ops.drill_passed/failed`, `ops.alert_opened/resolved` action/actor/subjectKind `ops`/subjectId (`snapshotId`/`unauthorized`/alert key)/closed details; `projectId:null`; closed log/data fields; append failure surfaces `AUDIT_FAILED`/never reports success; alert open twice updates same deduped issue without second audit, resolve appends one `ops.alert_resolved` and closes same issue; stable key composition for all categories/environments/discriminators; issue title/labels/body closed no secret/PII |
| `tests/ops/crypto.test.ts` | `BACKUP_ENCRYPTION_KEY` hex/base64 32-byte parsing + `BACKUP_ENCRYPTION_KEY_V<n>`/version selection; AES-256-GCM envelope `{keyVersion,nonce,authTag,ciphertext}` round-trip + gzip; fresh 12-byte nonce each call; wrong key/tampered ciphertext/nonce/authTag/keyVersion fail `DECRYPT_FAILED`/`INTEGRITY_FAILED` with no plaintext; missing/short key error no key leak; manifest exact six fields strict validation rejects extra/missing/invalid/UUID/date/bytes/checksum/kind; checksum = sha256 stored artifact bytes checked before decrypt; key never logged/serialized into manifest/artifact plaintext |
| `tests/ops/storage.test.ts` | Memory/directory artifact stores put-if-absent keyed snapshotId, matching-checksum reuse without duplicate, conflicting checksum `SNAPSHOT_EXISTS` preserving original; list/get/delete/usageBytes; directory atomic temp+rename leaves no temp file and safe filenames; retention prune expired daily (>7d)/weekly (>30d), keep 7 daily + 4 weekly, non-Sunday pre-upload trim <=6 daily, Sunday trim <=6 daily + <=3 weekly = 9 + 2 uploads = 11 <=12 snapshots (<=480 MB < 500 MB), fresh snapshots untouched; quota alert >=400 MB (80%), fail closed `STORAGE_QUOTA_EXCEEDED` above 480 MB planned peak, `OVERSIZE` >40 MB; GitHub Artifact REST adapter stubbed fetch (api URL, token/headers, list/download/delete/upload, retention-days, no body/token logs, 5xx mapped `STORAGE_FAILED`) |
| `tests/ops/exporter.test.ts` | PGlite logical exporter captures all U1–U7 tables + `owner_session` fixture rows and metadata `{name,rowCount,checksum}` with canonical deterministic SHA-256; row-order-independent checksum changes on content change; import into fresh PGlite restores data FK-safe and clears `owner_session` before commit; schema/migration compatibility marker mismatch fails `SCHEMA_MISMATCH`; row count/checksum mismatch fails `ROW_COUNT_MISMATCH`/`CHECKSUM_MISMATCH`; production adapter command/fallback wiring with stubbed exec/pg and production target refusal; no SQL/rows/secrets logged |
| `tests/ops/c15-contract.test.ts` | Pins exactly C15 `backup(snapshotId)` -> `{snapshotId,createdAt,bytes,checksum}`, `verify(snapshotId)` -> `{restorable,checkedAt}`, `restore(snapshotId)` -> `{restoredAt,tables}`, `listRetained()` -> `{snapshotId,createdAt}[]`; no extra/renamed fields; manifest exact six keys; verify read-only (valid/corrupt/missing) no DB/audit mutation; restore 30-min timeout constant/isolation; listRetained newest-first safe fields only; non-UUID input rejected closed; injectable seams zero live network/DB provider calls |
| `tests/ops/backup.test.ts` | Full export/gzip/encrypt/manifest/upload record exact shape; IST calendar date naming `backup-daily-<IST YYYY-MM-DD>` across 20:30 UTC boundary and Sunday weekly copy `backup-weekly-<IST date>` only on IST Sunday; envelope accepts <=100k rows/<=100 MB and rejects >100k rows or >100 MB or >40 MB stored with `OVERSIZE` never truncate/drop, previous snapshot untouched; one transient retry reuses same snapshotId + put-if-absent no duplicate; non-transient validation/integrity/oversize/audit failures no retry; audit append failure fails `AUDIT_FAILED` never success; failure at each step leaves no partial artifact/manifest and preserves previous good snapshot; concurrent backup lock refused `LOCKED`/consistent repeatable-read export; 10-project growth inside bounds |
| `tests/ops/restore.test.ts` | Owner token constant-time check accepts correct fake token/rejects missing/wrong/foreign (`UNAUTHORIZED`); wrong/missing `RESTORE_CONFIRM` (`INVALID_SNAPSHOT`); concrete target guard allows local PGlite/allowlisted prefix and refuses `NODE_ENV=production`, `APP_ENV=production`, `RENDER=true`, production URL match, disallowed prefix (`TARGET_REFUSED`) before decryption/DB access; refusal/unauthorized zero business-data/restore change + exactly one `ops.restore_failed` row; successful owner restore verifies manifest/checksum before decrypt, restores U1–U7 FK-safe, clears/excludes `owner_session` before commit (old session/cookie rejected), verifies row counts + `/api/ready`, appends `ops.restore_completed` with snapshotId; corrupt/tampered checksum/wrong key fails before any DB write (`INTEGRITY_FAILED`/`DECRYPT_FAILED`) + audit; audit-append failure rolls back/never reports success; transaction error rollback target unchanged; 30-min timeout wrapper |
| `tests/ops/drill.test.ts` | Scheduled drill runs only first Monday IST (UTC cron `30 21 * * 0` + IST day-of-month 1–7 guard; non-first Mondays skipped, `workflow_dispatch` always runs/skips guard); drill always refuses production target and never consults `RESTORE_ALLOW_PRODUCTION` (non-production isolated drill allowed without/with env); intact snapshot passes explicit checks (`verify(snapshotId).restorable`, manifest vs restored table count, schema/migration compatibility, per-table row counts + SHA-256 checksums, isolated DB readiness); each mismatch fails closed (`SCHEMA_MISMATCH`/`ROW_COUNT_MISMATCH`/`CHECKSUM_MISMATCH`/`INTEGRITY_FAILED`) + `ops.drill_failed` + alert; corrupt/tampered/wrong-key fails before import; failure opens/updates one deduped issue; success closes open drill issue + one `ops.alert_resolved`; audit failure fails `AUDIT_FAILED` + alert; `listRetained` newest-first selects newest intact |
| `tests/ops/backup-watch.test.ts` | `scripts/ops-backup-watch.mjs` injectable GitHub artifacts/issues/clock seam: artifact present exits 0 and closes resolved missed-backup issue + one `ops.alert_resolved`; absent/expired opens/updates one deduped `ops-alert` issue labelled `backup-missed`, optional one `ops.alert_opened`, exits non-zero; repeated absent no duplicate issue/audit; IST date rule across 20:30 UTC boundary matches backup artifact name; expired artifact treated absent; missing/expired boundary; issue body closed no secrets/PII; API error closed non-zero |
| `tests/ops/monitor.test.ts` | `scripts/ops-monitor.mjs` injected fetch/clock/audit: 3 consecutive failures across `/api/health` or `/api/ready`/timeout open one alert; next passing check resolves; 10 s timeout counts as failure post-warmup; Render cold start first timeout/network/502-504 before any health response classified `cold_start`/warmup reported with label+elapsed, does not increment failure count, retries 15 s up to 3 startup attempts (~90 s grace), still unreachable after grace alerts; post-warmup 3 failures alert; external dashboard mode writes no C2 rows; optional owner-run DB mode appends one `ops.alert_opened`/`ops.alert_resolved` pair; closed `ops.monitor_check` fields/no secrets/PII; no busy loop/fake timers |
| `tests/ops/scripts-cli.test.ts` | CLI/exported seams for `scripts/ops-backup.mjs`, `ops-backup-watch.mjs`, `ops-drill.mjs`, `ops-restore.mjs`, `ops-monitor.mjs`: behavior with injected seams, exit codes 0/non-zero, job summary closed manifest fields only, `RESTORE_OWNER_TOKEN` local-only/refusal single audit row, no restore route/workflow_dispatch, alarm issue create/update/close wiring, no secret/PII output, default env wiring rejects missing config closed |
| `tests/ops/ci-contract.test.ts` | Static checks: `.github/workflows/ci.yml` unchanged/single `npm run ci`/30-min timeout/no-live guard; `package.json` `ci` script and coverage floors unchanged/no new dependency; `ops-backup.yml` parsed YAML exact crons `30 20 * * *` + `30 22 * * *`, per-job `if:` guards ensure unique daily run set (one backup + one watch), concurrency, `timeout-minutes <= 30`, per-job permissions backup `actions: write`/watch `actions: read`/`issues: write`/`contents: read`, no restore job/dispatch, no monitor schedule; `ops-drill.yml` exact cron `30 21 * * 0`, `workflow_dispatch` only/no inputs/restore, IST first-Monday guard script check, permissions `contents: read`/`actions: read`/`issues: write`, timeout <=30, concurrency; retention math 7+4=11, trim <=6 daily, Sunday 9+2=11<=12 snapshots <=480MB<500MB; estimated monthly minutes <=~100<2000; no real secret literals/token in workflows/scripts/docs/tests and `RESTORE_OWNER_TOKEN` absent from workflow/GitHub secrets; `/api/health` four-key frozen shape and `tests/api/health.test.ts` unchanged; `/api/ready` in `PUBLIC_API`; retired modules/migrations/pages untouched |
| `tests/ops/log-shape.test.ts` | Planted fake secret/DB URL/token/key/PII/row values through backup/restore/drill/monitor/alert flows absent from emitted logs, manifests, artifacts, audit rows, issue titles/bodies/labels, workflow summaries, errors; every emitted event uses only allowed closed keys `{event,operation,snapshotId?,state?,errorCode?,attempt?,durationMs?}` and valid closed errorCodes/event names; `/api/ready` degraded emits closed `ops.ready_failed`; validator rejects unknown fields/values; no payload bytes/rows in logs; key/`RESTORE_OWNER_TOKEN` absent from serialized output |
| `tests/ops/integration.test.ts` | End-to-end PGlite: seed U1–U7 fixture rows -> backup -> verify restorable -> listRetained -> tamper/wrong-key verify false -> restore into fresh PGlite clears sessions/restores rows/audit; drill passes on isolated PGlite and fails on schema/row/checksum mismatch with closed alert/audit; retry idempotency no duplicate artifact; refusal zero business-data change + exactly one `ops.restore_failed`; alert dedupe/resolve across backup/watch/drill; local monitor cold-start-to-recovery fake fetch/clock flow |
| `tests/api/ready.test.ts` | `GET /api/ready` returns 200 exact C16 `{status:'ok', checks:{database,storage,queue}}` when all checks pass; each failing/timeout check returns 503 `{status:'degraded', checks:{... ok|fail}}`; three checks run in parallel and each has independent hard 10 s in-process timeout returning closed 503 not hang (fake timers/injected slow check); timeout/failure closed errorCodes (`CHECK_TIMEOUT`/`DB_UNAVAILABLE`/`STORAGE_UNAVAILABLE`/`QUEUE_UNAVAILABLE`); never throws on throws/timeouts; no URL/bucket/secret/PII/stack/count/error text in body or logs; unauthenticated request allowed via `PUBLIC_API`, existing auth/origin behavior unchanged; GET-only dynamic no-cache |
| `tests/api/health-timeout.test.ts` | `/api/health` hard 10 s in-process timeout returns exact frozen four-key body `{app:'ok', db:'fail', lastTickAt:null, version}` with 503 and no `status` key; healthy path still exact four keys 200; middleware allows `/api/health` and `/api/ready` unauthenticated without rate-limit/session/origin; existing `tests/api/health.test.ts` remains untouched and green |

## Mocking and stubbing guidance

- Use real PGlite/Drizzle and real existing migrations/fixtures for integration behavior: seed U1–U7 tables with real repository/service functions or existing seed helpers, then inject test `DatabaseExporter`/`ArtifactStore` around real PGlite connections. No production-only shortcuts.
- Stub only external boundaries with explicit spies: GitHub Artifact REST via `fetch` stub (or injected `GitHubApi`) returning scripted list/download/upload/delete/5xx; provider/GitHub/network spies assert zero live calls; child_process exec stub for production `pg_dump`/`psql` adapter command wiring.
- Clock injection: fixed `now` dates at 02:00/04:00 IST and 20:30 UTC boundary (`2026-12-12T20:30:00Z` = Sunday 2026-12-13 02:00 IST; `2026-12-13T20:30:00Z` = Monday 2026-12-14 02:00 IST), confirmation/overcap not used but ops timestamps/retention days (7/30), drill first Monday (IST day 1–7) and non-first Monday, 15 s cold-start retry steps/90 s grace, 10 s timeouts, 30-min restore timeout; no real waits/sleeps.
- Logger capture: inject a test logger collecting `(event, fields)` and assert exact closed field names/values; verify planted secrets/PII/DB URL/encryption key/token/rows never appear in captured fields, audit rows (`select` from `audit_entry`), manifests, issue payloads, summaries or error messages.
- Crypto/files: use planted fake 32-byte keys in hex/base64 and fake key version env (`BACKUP_ENCRYPTION_KEY_V2`); temp directories per test cleaned up; never print keys/tokens in assertion messages.
- Auth/guard CLI tests: hash the fake owner token into `RESTORE_OWNER_TOKEN_HASH` (or expected token digest) and assert constant-time path `verifyOwnerToken`; test `RESTORE_CONFIRM` exact UUID vs mismatch; env matrices for `NODE_ENV=production`, `APP_ENV=production`, `RENDER=true`, `PRODUCTION_DATABASE_URL` match and explicit override pair; assert no DB writes/no decryption on refusal and exactly one `ops.restore_failed` audit row.
- Route/middleware tests: import real `GET` handlers and real `src/middleware.ts`; use fake timers for timeout paths; assert exact JSON keys/status codes and no secret/error text.
- Workflow/static tests: read actual `.github/workflows/ops-backup.yml`, `ops-drill.yml`, `ci.yml`, `package.json`, `tests/api/health.test.ts`, `src/middleware.ts`, `src/app/api/health/route.ts`, `src/foundation/operations/**`, `scripts/ops-*.mjs`, `docs/ops-runbook.md` from disk; parse YAML minimally/string assertions for exact cron/permissions/job `if:` guards; assert forbidden patterns absent (monitor schedule, restore dispatch, real secret literals, `RESTORE_OWNER_TOKEN` in workflow env/secrets).

## Test data management

- `freshDb(db)` resets all tables via existing helpers, including `owner_session` for restore-clearing tests; `clearU2Tables` unchanged unless needed (U9 adds no table, so do not modify its table list). Seed U1–U7 fixture projects/records/storage metadata/jobs for logical export tests; capture session rows before restore and assert zero `owner_session` rows after restore; old session cookie/server-side row check rejected.
- IDs are valid UUIDs; snapshot IDs generated per test via `randomUUID()` or fixed deterministic UUID fixtures; artifact names use IST date fixtures; manifest fields have deterministic createdAt/bytes/checksum; tampering modifies ciphertext/nonce/authTag/checksum/manifest kind/keyVersion fields by one byte/field for each negative test.
- Fake values for negative assertions are clearly fake/planted (`sk_test_U9_PLANT_...`, `postgres://user:pass@db.invalid/none`, `buyer-fixture-u9@example.invalid`, `RESTORE_OWNER_TOKEN_PLANT_...`); assert they never appear in outputs. Never use real credentials/keys or live URLs.
- PGlite target for restore/drill is always a fresh in-memory/temp PGlite (isolated ephemeral) initialized through existing migrations; drill tests run the same fixture through the production guard matrix and assert production target untouched/refused.
- Test cleanup closes PGlite handles and removes temp dirs/artifacts per test; no leftover encrypted snapshots/temp files from tests in repo or workspace; fake secrets only in test code.

## Test-after order

1. Verify workspace boundaries, record no new table/migration/dependency (Step 1), then write/run `tests/ops/audit.test.ts` (Step 2).
2. Crypto/encryption envelope + manifest and `tests/ops/crypto.test.ts` (Step 3).
3. Storage adapters/retention/quota and `tests/ops/storage.test.ts` (Step 4).
4. Logical exporter/checks and `tests/ops/exporter.test.ts` (Step 5).
5. C15 operations core and `tests/ops/c15-contract.test.ts` (Step 6).
6. Backup/restore/drill behavior/security and their tests (Step 7).
7. `/api/ready` + `/api/health` timeout + middleware tests (Step 8).
8. Scripts and script tests/docs (Steps 9-10).
9. Workflow/contract/log-shape/integration tests and final typecheck/lint/build (Step 11); code summary/traceability/source-manifest under `code-generation/` (Step 11).
10. Build and Test runs full `npm run ci` including Playwright console/legacy suite, coverage floor, budget/timing (Step 12).
