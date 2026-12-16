# Code Summary — u9-operations

U9 Operations implemented from the approved plan, NFR requirements/design, infrastructure design and C15/C16/C2 addendum. U9 owns no business table and adds no migration, paid service, npm dependency, restore HTTP route or restore `workflow_dispatch`. The frozen `/api/health` four-key body, `tests/api/health.test.ts` and `.github/workflows/ci.yml` are unchanged.

## Files created or modified

### Operations module (`src/foundation/operations/`)
- `types.ts` — closed ops error codes (including readiness codes `STORAGE_UNAVAILABLE`/`QUEUE_UNAVAILABLE`/`CHECK_TIMEOUT`), C15 contract shapes, artifact/exporter/audit/logger interfaces, retention/quota/timeout constants (40 MB snapshot, 7+4 retention, 12 snapshots/480 MB cap, 400 MB alert, 100k rows/100 MB uncompressed, 30-min restore/backup timeout, 10 s readiness/health timeout).
- `errors.ts` — closed error factory/`OpsError`, UUID validation, transient retry classification, plain messages with no SQL/secret/PII.
- `crypto.ts` — AES-256-GCM encryption/gzip, hex/base64 32-byte key resolution and versioned key ring (`BACKUP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY_V<n>`, `BACKUP_ENCRYPTION_KEY_VERSION`), strict envelope `{keyVersion,nonce,authTag,ciphertext}`, strict six-field manifest validation, checksum over stored encrypted artifact bytes verified before authenticated decryption, bounded gunzip.
- `log.ts` — closed event/field/state/error vocabulary validator (`ops.backup_*`, `ops.restore_*`, `ops.drill_*`, `ops.monitor_check`, `ops.alert_*`, `ops.ready_failed`).
- `time.ts` — IST (UTC+05:30, no DST) date/weekday helpers, first-Monday check, IST artifact naming and UTC date helper.
- `storage.ts` — memory, atomic directory (temp+rename) and private GitHub artifact store adapters with put-if-absent semantics, retention planning (expired prune; pre-upload trim `<=6` daily and Sunday `<=6` daily + `<=3` weekly = 9, leaving upload headroom), quota arithmetic (alert >=400 MB; fail closed >480 MB/oversize).
- `audit.ts` — C2 `opsBackupAudit`, `opsRestoreAudit`, `opsDrillAudit`, `opsAlertAudit` closed mappings (`projectId:null`, `subjectKind:'ops'`, closed details) and `createAuditSink` over U1 `appendAudit` with transactional `appendTo`; append failure surfaces `AUDIT_FAILED` and is never swallowed.
- `alerts.ts` — stable `ops:<category>:<environment>[:<discriminator>]` keys, deduped issue claim/update/resolve with one audit on first open and one on resolution, closed issue body fields (no secrets/PII).
- `exporter.ts` — generic public-table logical exporter for PGlite (`createPgliteExporter`) and `pg` (`createPgExporter`), deterministic table metadata (row counts + canonical SHA-256 row checksums), FK-safe transactional import clearing `owner_session` before commit, append-only `audit_entry` handled without DELETE/TRUNCATE triggers, audit inside same transaction, verify-restored metadata comparison (allows the completion audit row and cleared sessions).
- `checks.ts` — verify order (manifest -> checksum -> key version -> authenticated AES-256-GCM decrypt -> gzip -> logical doc) and strict post-restore/drill table count/schema/row-count/checksum/readiness checks.
- `service.ts` — C15 `createOperations` (`backup`, `verify`, `restore`, `listRetained`) + `performBackup`; single lock, one transient retry with same snapshotId, audit failure fails operation, restore/backup hard timeout, audit inside restore transaction (rolls back on audit failure), read-only verify/list.
- `readiness.ts` — C16 parallel database/storage/queue checks each wrapped in an independent hard in-process timeout, closed 200/503 result, closed `ops.ready_failed` log, default DB/storage/queue checks.

### Route/middleware
- `src/app/api/ready/route.ts` (new) — Node dynamic GET `/api/ready`, `maxDuration=10`, C16 `{status,checks}` 200/503, `Cache-Control: no-store`, generic fail-safe catch, test seam for injected checks.
- `src/app/api/health/route.ts` — same frozen four-key body/statuses, added in-process hard 10 s timeout returning frozen 503 body, `maxDuration=10`, no new keys/status key; `tests/api/health.test.ts` untouched.
- `src/middleware.ts` — added `/api/ready` to `PUBLIC_API` only; all other behavior unchanged.

### Plain Node scripts
- `scripts/ops-runtime.mjs` (new) — dependency-free runtime helpers for scripts: AES-256-GCM/gzip encrypt/decrypt, canonical row checksums, generic logical export/import/readMetadata over PGlite/`pg`, directory bundle store with atomic writes, U1 C2 audit insert via SQL.
- `scripts/ops-backup.mjs` — `runBackupJob` seam wrapper + operational main (export/encrypt/two IST-named bundles on Sunday/closed summary/audit) with job outputs for artifact upload; failure exits non-zero and reports `ops.backup_failed`.
- `scripts/ops-backup-watch.mjs` — `runBackupWatch` IST-date artifact check (present -> exit 0/close resolved issue; absent/expired -> dedupe issue + non-zero), CLI GitHub API wiring.
- `scripts/ops-restore.mjs` — `verifyOwnerToken` (SHA-256 + `timingSafeEqual`), concrete `guardRestoreTarget`, `runOwnerRestore` (token -> confirm -> target guard -> restore; refusal zero restore calls + one `ops.restore_failed` audit row), operational main over runtime bundle store/target.
- `scripts/ops-drill.mjs` — `shouldRunScheduledDrill`, `isDrillTargetAllowed` (always refuses production, never consults `RESTORE_ALLOW_PRODUCTION`), `runDrill` seam + operational main over downloaded artifacts and isolated PGlite target; closed audit/alert/exit codes.
- `scripts/ops-monitor.mjs` — stateful 3-consecutive-failure monitor with 10 s timeouts, Render `cold_start` classification/report/grace retries (15 s up to 3 attempts), open-once/recover resolve, external-dashboard no-C2 mode, optional owner-run audit, closed logs.

### Workflows and docs
- `.github/workflows/ops-backup.yml` (new) — two schedule crons (`30 20 * * *` backup, `30 22 * * *` watch) with per-job `if` guards, per-job permissions (backup `actions: write`, watch `actions: read`, both `issues: write`/`contents: read`), concurrency, 30-min timeout, encrypted artifact upload steps (daily 7-day, weekly Sunday 30-day), no monitor/restore.
- `.github/workflows/ops-drill.yml` (new) — UTC cron `30 21 * * 0`, `workflow_dispatch: {}` only, download backup artifacts, isolated PGlite drill, permissions `contents: read`/`actions: read`/`issues: write`, concurrency, 30-min timeout.
- `docs/ops-runbook.md` (new) — owner prerequisites, backup/watch/drill schedules, retention/quota math, owner-only local restore procedure/guards, monitoring/cold-start, closed logs/audit, deployment smoke/rollback and free-tier quotas.

### Tests (new; 16 files, 87 tests)
- `tests/ops/audit.test.ts` (7), `crypto.test.ts` (7), `storage.test.ts` (6), `exporter.test.ts` (5), `c15-contract.test.ts` (5), `backup.test.ts` (7), `restore.test.ts` (4), `drill.test.ts` (6), `backup-watch.test.ts` (4), `monitor.test.ts` (5), `scripts-cli.test.ts` (5), `ci-contract.test.ts` (7), `log-shape.test.ts` (5), `integration.test.ts` (3).
- `tests/api/ready.test.ts` (8) and `tests/api/health-timeout.test.ts` (3).
- Existing `tests/ops/status.test.ts`/`u2-status.test.ts` and frozen `tests/api/health.test.ts` remain untouched and green.

## Key decisions and deviations

- **No new data-model elements/tables/migrations**; U9 uses artifact manifests, C2 `audit_entry`, GitHub issues and external monitor state. `drizzle/` remains `0000`–`0013`.
- **Logical import keeps `audit_entry` append-only**: instead of TRUNCATE/DELETE (refused by the existing immutability trigger), restore deletes other tables FK-safe and inserts audit rows `ON CONFLICT DO NOTHING`, then appends the restore completion audit inside the same transaction. Verify-restored allows the new completion audit row and expects `owner_session` empty.
- **Checksum scope**: manifest checksum is SHA-256 of stored encrypted artifact bytes, checked before authenticated decryption; wrong key/tampered envelope fails `DECRYPT_FAILED` with zero target writes.
- **Readiness error codes**: extended U9's closed `OpsErrorCode` union with `STORAGE_UNAVAILABLE`, `QUEUE_UNAVAILABLE` and `CHECK_TIMEOUT` so `/api/ready` degraded logs use the closed design vocabulary.
- **Storage quota**: implementation enforces the 12 x 40 MB = 480 MB peak cap and 400 MB alert threshold; `SNAPSHOT_BYTES_HARD_CAP` constant remains 500 MB from the Free-tier repository storage cap while quota arithmetic fails closed at 480 MB.
- **Scripts runtime**: scripts remain plain Node 22 ESM with exported seams for tests; their main entrypoints use `scripts/ops-runtime.mjs` for real DB/encryption/directory bundle work in GitHub Actions (artifacts uploaded/downloaded with official free `actions/upload-artifact`/`download-artifact`). The backup main enforces repeatable-read read-only export, 100k row/100 MB/40 MB caps, pre-upload retention trim, 480 MB fail-closed quota, 400 MB quota alert, single transient retry with same snapshotId/put-if-absent, and deduped failure alerts. The restore main validates exact manifest fields/bytes/checksum/keyVersion before decrypt, then verifies every restored table's row count/checksum and readiness before success. Drill/watch mains wire deduped GitHub issue alerts and C2 alert audit rows and fail closed when audit is unavailable; `ops-drill` main throws/labels `AUDIT_FAILED` if the audit DB is absent. Readiness route logs closed `ops.ready_failed`; default storage check probes the owning storage interface; monitor cold-start path dedupes open alerts; backup path emits one closed `storage-quota` alert per UTC day.
- **No new npm dependency, no paid service, no changes to `ci.yml` or `npm run ci`**.

## Verification

- `npx vitest run tests/ops tests/api/ready.test.ts tests/api/health-timeout.test.ts` — 18 files, 95 tests passed; with frozen `tests/api/health.test.ts` included, 19 files / 100 tests passed (includes existing `tests/ops/status.test.ts` 8 and `u2-status.test.ts` 2).
- `npx vitest run tests/api/health.test.ts` — 3 tests passed, file untouched.
- `npm run typecheck` — passed.
- `npm run lint` — 0 errors (existing project warnings only).
- `npm run build` — passed (Next.js production build includes `/api/ready`).

## Tests written but not executed in this stage

- Full `npm run ci` (project-wide coverage floor 80/80/80/75, Playwright e2e including U8 console/legacy specs, console budget and production timing) is deferred to Build and Test per plan Step 12; unit-scoped suites above were run.

## Traceability

`traceability.json` maps every upstream AC/NFR/BR ID to implementation/test files; see `source-manifest.json` for all claimed source paths.
