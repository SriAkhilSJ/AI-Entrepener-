# U9 Operations Runbook

Free-tier operations for AI Entrepreneur v1: encrypted backups, restore drill, owner-only restore, health/readiness monitoring, and alerts. U9 owns no database table; all audit entries are appended through U1 C2 `audit_entry`.

## Owner prerequisites

Configure these in the GitHub repository/Render dashboard; never commit them to the repo:

- `DATABASE_URL` — existing Postgres connection (GitHub Actions secret and Render env).
- `BACKUP_ENCRYPTION_KEY` — 32-byte key encoded as 64 hex characters or base64; optional `BACKUP_ENCRYPTION_KEY_V<n>` and `BACKUP_ENCRYPTION_KEY_VERSION` (default 1) for rotation. Keys stay only in secret stores, never in artifacts, manifests or logs.
- Optional `OPS_ENVIRONMENT` (default `production`) and `APP_ORIGIN` / smoke target URL.
- Owner-configured free external uptime/cron monitor (UptimeRobot free or cron-job.org free): poll `GET /api/health` and `GET /api/ready` every 10 minutes or less, 10-second request timeout, one alert after 3 consecutive post-warmup failures, resolve on next pass. The external monitor keeps its state/dashboard, writes no C2 audit row, and is not a GitHub Actions schedule.
- `RESTORE_OWNER_TOKEN` — high-entropy owner token kept **only on the owner's local machine**, never in GitHub Actions, Render, repository secrets, workflow files, logs, artifacts or docs. Store only its SHA-256 hex digest as `RESTORE_OWNER_TOKEN_HASH` in the local environment if preferred.

## Scheduled backups and missed-backup watch

`.github/workflows/ops-backup.yml` has one schedule trigger with two cron entries and per-job guards:

- `backup` job runs only for cron `30 20 * * *` UTC (02:00 IST next day). It exports all U1–U7 tables consistently, gzips, encrypts with AES-256-GCM (fresh 96-bit nonce, key version in envelope), uploads the encrypted artifact + exact manifest `{snapshotId, createdAt, bytes, checksum, keyVersion, kind}` as a private GitHub Actions artifact. Daily artifacts use `backup-daily-<IST YYYY-MM-DD>` (`retention-days` 7). On IST Sunday the same job also uploads `backup-weekly-<IST YYYY-MM-DD>` (`retention-days` 30). Artifact names and Sunday selection use IST calendar date/weekday from the injected clock, not UTC date.
- `ops-backup-watch` job runs only for cron `30 22 * * *` UTC (04:00 IST next day). It checks that today's IST `backup-daily-<date>` artifact exists and is not expired. Missing/expired: opens or updates one deduped `ops-alert` issue labelled `backup-missed`, optional one `ops.alert_opened` audit, exits non-zero. Present: exits 0 and closes resolved missed-backup issue with one `ops.alert_resolved`.
- Permissions: backup job `contents: read`, `actions: write` (prune/upload), `issues: write`; watch job `contents: read`, `actions: read`, `issues: write`. Built-in `GITHUB_TOKEN` only.
- Concurrency group `ops-backup`, `timeout-minutes: 30`, single backup+watch daily run set (guards prevent cross-trigger).
- Retention/prune: before upload, prune expired artifacts and trim headroom: non-Sunday keep `<=6` daily; Sunday keep `<=6` daily + `<=3` weekly = 9, then upload new daily + weekly one at a time (peak 11 <= 12 snapshots = <=480 MB < 500 MB GitHub Free artifact cap). Retained after upload: 7 daily + 4 weekly. Quota alert at >=80% (400 MB); oversize snapshot (>40 MB stored) fails closed, never truncates. Previous good snapshot is preserved on any failure.
- One transient retry at most for DB/network/artifact API failures, reusing the same `snapshotId`; put-if-absent reuses matching checksum, refuses conflicting checksum with `SNAPSHOT_EXISTS` (no duplicate artifact).
- Failure/audit failure: closed `ops.backup_failed` log, C2 `ops.backup_failed` audit, non-zero exit and deduped `ops-alert` issue; audit append failure exits non-zero (`AUDIT_FAILED`) and never reports success.

## Monthly restore drill

`.github/workflows/ops-drill.yml`:

- UTC cron `30 21 * * 0` (Sunday 21:30 UTC = Monday 03:00 IST) plus `workflow_dispatch` for owner-triggered drills only. The script runs schedule invocations only when the injected clock's IST day-of-month is 1–7 (first Monday); `workflow_dispatch` skips the schedule guard.
- Permissions `contents: read`, `actions: read`, `issues: write`; concurrency `ops-drill`; `timeout-minutes: 30`.
- The drill **always refuses any production target** (`NODE_ENV=production`, `APP_ENV=production`, `RENDER=true`, `DATABASE_URL` matching `PRODUCTION_DATABASE_URL`) and **never consults `RESTORE_ALLOW_PRODUCTION`**. It restores the newest intact encrypted snapshot into an isolated clean ephemeral PGlite/Postgres target and verifies:
  1. `verify(snapshotId).restorable` (manifest/checksum/key version/auth tag/decryption);
  2. manifest table count equals restored table count;
  3. schema/migration compatibility;
  4. per-table row counts and canonical SHA-256 content checksums;
  5. isolated target readiness.
- Success appends `ops.drill_passed` and closes open drill alert with `ops.alert_resolved`; failure appends `ops.drill_failed`, opens/updates deduped `ops-alert` issue and exits non-zero. Audit append failure fails drill with `AUDIT_FAILED` and raises alert. No production data is touched. No restore `workflow_dispatch` exists.

## Owner-only local restore

Restore is **not** exposed as an HTTP route or GitHub Actions workflow. Run locally on the owner's machine:

1. Ensure `RESTORE_OWNER_TOKEN` is set to the owner token (local shell only). Never place it in GitHub Actions/Render/repo secrets.
2. Set `RESTORE_CONFIRM=<snapshotId>` equal to the snapshot UUID to restore.
3. Configure an approved target: either `TARGET_PGLITE_DATA_DIR` (local PGlite path) or `TARGET_DATABASE_URL=postgres://...` starting with `RESTORE_ALLOWED_TARGET_PREFIX`, plus `RESTORE_OWNER_TOKEN_HASH` (or expected token) for constant-time comparison.
4. Production targets are refused when `NODE_ENV=production`, `APP_ENV=production`, `RENDER=true` or target matches `PRODUCTION_DATABASE_URL`, unless the explicit owner override pair `RESTORE_ALLOW_PRODUCTION=1` and `RESTORE_PRODUCTION_CONFIRM=<snapshotId>` is supplied; this override applies only to the local restore CLI, never the drill.
5. Run `node scripts/ops-restore.mjs <snapshotId>` (or import `runOwnerRestore` in tests).

Safety behavior:

- Token check uses SHA-256 + `timingSafeEqual`; token/confirm/target guard runs before decryption/DB access.
- Any refusal (`UNAUTHORIZED`, `INVALID_SNAPSHOT`, `TARGET_REFUSED`) makes **zero business-data/restore change** and appends **exactly one** `ops.restore_failed` C2 audit row (actor `system`).
- Verified restore checks manifest/checksum/key version then authenticated AES-256-GCM decrypt; wrong key/tampered ciphertext/nonce/auth tag/checksum/manifest is refused before any DB write with `INTEGRITY_FAILED`/`DECRYPT_FAILED` and failure audit.
- Restore imports all U1–U7 tables FK-safe inside a transaction, clears all `owner_session` rows before commit (old cookies/sessions are rejected; owner signs in again), verifies row counts/checksums and `/api/ready`, and appends `ops.restore_completed` with the snapshotId before commit. Audit failure rolls back and never reports unaudited success.
- 30-minute hard timeout; error/timeout rolls back; previous encrypted backup remains for rollback. The restore script never prints keys/tokens/PII.

## Monitoring and readiness

- `GET /api/health` keeps the frozen four-key body `{app, db, lastTickAt, version}` (200 when DB answers, 503 otherwise) and enforces a hard 10-second in-process timeout returning the same frozen 503 shape. `tests/api/health.test.ts` remains unchanged.
- `GET /api/ready` is the C16 readiness endpoint (unauthenticated, added to middleware `PUBLIC_API`): runs database, storage and queue checks in parallel, each with a 10-second in-process timeout, and returns 200 `{status:'ok', checks:{database:'ok', storage:'ok', queue:'ok'}}` or 503 `{status:'degraded', checks:{...}}`; never throws or leaks URLs/secrets/counts/error text; logs only closed `ops.ready_failed` fields.
- Render free cold start: the external monitor classifies a first timeout/network error/502-504 before any health response as `cold_start`/warmup, reports label + elapsed time, does not increment failure count, retries after 15 s up to 3 startup attempts (~90 s grace); after health 200, normal readiness/failure counting applies. `/api/ready` itself never waits for cold start.
- `scripts/ops-monitor.mjs` mirrors the 3-failure/timeout/cold-start/open-once/resolve logic for local/manual checks and tests with injected fetch/clock. External dashboard alerts write no C2 rows; optional owner-run with DB credentials may append `ops.alert_opened`/`ops.alert_resolved`.
- Alerts use stable key `ops:<category>:<environment>[:<discriminator>]`; repo-controlled alerts are deduped GitHub issues titled `[ops-alert] <category> <environment> <discriminator>` with labels `ops-alert` + category, closed on next success with one `ops.alert_resolved`. Closed body fields only (`category`, `environment`, `time`, `snapshotId?`, `day?`, `errorCode?`).

## Events, audit and privacy

- Closed logs: `ops.backup_started/completed/failed`, `ops.restore_started/completed/failed`, `ops.drill_started/completed/failed`, `ops.monitor_check`, `ops.alert_opened/resolved`, `ops.ready_failed`; fields limited to `{event, operation, snapshotId?, state?, errorCode?, attempt?, durationMs?}`.
- C2 audit: actions `ops.backup_completed/failed`, `ops.restore_completed/failed`, `ops.drill_passed/failed`, `ops.alert_opened/resolved`; `projectId: null`, `subjectKind: 'ops'`, `subjectId` snapshotId/`unauthorized`/alert key, closed details per design. Append failure fails the operation/never reports unaudited success.
- Never log/emit database URLs, encryption keys, tokens, ciphertext/plaintext payloads, rows, customer PII, project names or provider raw responses in logs, audits, manifests, artifacts, issues, status or summaries.

## Deployment, smoke and rollback

1. Work on a branch with PR review; push every change so the owner sees the exact diff. CI (`npm run ci`, `.github/workflows/ci.yml` unchanged) must be green before merge.
2. Merge to `main` deploys the existing Render free web service via dashboard config; external free keep-alive pings `/api/health` every 10 minutes.
3. Smoke checks: public `GET /api/health` 200 with exact four keys; `GET /api/ready` 200 closed C16 shape (503 during cold start is reported separately); `/console` redirects to `/signin?next=/console`; `/api/console/*` unauthenticated 401 and foreign-origin write with session 403; legacy `/queue` reachable; direct sign-in default still `/queue`.
4. Rollback: redeploy the previous successful Render build from the dashboard; U9 adds no migration/table, so there is no schema rollback. Last good encrypted artifact remains in private GitHub artifacts for owner restore.

## Quotas and cost

- GitHub Free private worst case: 2,000 Linux minutes/month, 500 MB artifact storage. Scheduled ops: backup ~1 min/day (~30 min/month), watch ~1 min/day (~30 min/month), drill <=30 min/month = <=~100 minutes/month; no GitHub monitor schedule (would be ~4,320 runs/month). CI remains the existing `npm run ci` workflow within its 30-minute timeout.
- Artifacts: peak retained + in-flight <= 12 snapshots x 40 MB = 480 MB < 500 MB; 7 daily + 4 weekly retained; quota alert at 400 MB.
- No paid hosting, backup SaaS, paid monitor, paid database, new service, Docker or new npm dependency. `npm run ci` remains the single CI command and `ci.yml` stays unchanged.
