# Integration Test Instructions — AI Entrepreneur v1

Test strategy: **Standard** (`mvp`, brownfield, test-after). This file covers the key boundaries between units and the cross-unit journeys that a unit-scoped test cannot prove on its own. It is informed by every unit's `code-generation-plan.md`, `unit-test-instructions.md`, `code-summary.md`, the NFR requirement/design artifacts, and the approved contract/domain designs.

## 1. How integration tests run

- **Runner:** Vitest 3 with in-process PGlite (real Postgres engine and SQL) as `DATABASE_DRIVER=pglite`; no external database service and no live provider/Instagram/payment/model calls.
- **Setup:** `tests/setup.ts` provides fresh PGlite databases (`freshDb()`), test keys/tokens/`PRODUCT_STORE_DIR`, and cleared U1–U7 tables. Each unit's fixtures are under `tests/<unit>/fixtures.ts` or helpers; no production seed is used for unit/integration tests.
- **Browser layer:** Playwright real Chromium drives the assembled app against three seeded/unseeded servers (ports 3100, 3101, 3102) and the production timing server (3200). These are browser end-to-end checks, not DOM-emulator checks.
- **Network/stub rule:** all external boundaries (model hub, Instagram platform, payment provider, Canva/renderer where live, webhooks) are stubbed at their module seam. Torrent/SSRF and secret-leak tests inspect outbound calls; they must observe zero live network calls.

Full run (one command; also runs all unit tests):

```bash
npm run test:coverage
```

Browser run:

```bash
npx playwright install chromium   # once
npm run test:e2e
```

Targeted integration commands (use for diagnosis; the full suite is authoritative):

```bash
# cross-unit approval -> publish -> activity -> read
npx vitest run tests/voice/publish.test.ts tests/voice/idempotence.test.ts tests/voice/read.test.ts tests/clock/tick.test.ts

# run -> draft -> queue -> approval/edit/reject/render/authorization
npx vitest run tests/mind tests/content tests/api/u4-content.test.ts tests/api/u4-tick-worker.test.ts tests/api/run.test.ts tests/api/queue-actions.test.ts

# listing -> manufacture -> checkout -> webhook -> delivery -> refund -> affiliate/commission/privacy
npx vitest run tests/shop tests/commerce tests/api/checkout.test.ts tests/api/webhook-route.test.ts tests/api/u6-webhook.test.ts tests/api/u6-public.test.ts

# Instagram connect/webhook/insights/DM/tick
npx vitest run tests/instagram tests/api/u5-webhook.test.ts tests/api/u5-tick.test.ts tests/api/u5-instagram.test.ts

# learning projections, weekly analysis, experiment/revert, plan-change
npx vitest run tests/learning tests/api/u7-learning.test.ts tests/api/u7-tick.test.ts tests/api/plan-change.test.ts

# U8 console composition/BFF/security/accessibility boundary
npx vitest run tests/console tests/api/u8-console.test.ts tests/api/u8-console-middleware.test.ts tests/api/u8-console-nfr.test.ts

# U9 operations backup/restore/drill/readiness/integration
npx vitest run tests/ops tests/api/ready.test.ts tests/api/health-timeout.test.ts tests/api/health.test.ts
```

Do not treat a unit-scoped command as evidence for another unit's coverage floor; the project-wide floor is evidenced once by the full `npm run test:coverage` run.

## 2. Key boundaries to verify

| Boundary | What must be proved | Standing tests |
|---|---|---|
| U1 approval -> U2 publish | only the exact approved version/hash/queue tuple publishes; stale edit/paused/disconnected/rate-limited/unknown outcome sends nothing; one attempt = at most one platform call; failure leaves a resolvable row | `tests/voice/publish.test.ts`, `tests/voice/idempotence.test.ts`, `tests/voice/platform/client.test.ts` |
| U2 read -> U1 facts -> U5 dashboard | comments/reach are pulled on bounded schedules, deduped by cursor/hash, stored as facts with no secret/PII; dashboard reads facts not providers | `tests/voice/read.test.ts`, `tests/face/dashboard.test.ts` |
| U3 run -> U4 draft/render -> U1 queue -> approval | capped budget/stop-loss/per-operation quality confirmation/authorization tuple; malformed output creates no partial drafts; stale authorization is unusable after edit/pause; failed render stays retryable | `tests/mind/*`, `tests/content/*`, `tests/console/u4-refund-render.test.ts`, `tests/console/operation-confirmation-schema.test.ts` |
| U4 review -> U4 render -> U1 queue -> U2 publish | approve/edit/reject follow exact version+contentHash; edits invalidate approval and require re-evaluation; rejection needs reason; authorization binds amount/operation/ref and is single-use | `tests/content/review.test.ts`, `tests/content/authorization.test.ts`, `tests/console/u3-u4-confirmed-operation.test.ts` |
| U4 listing -> U6 shop -> U6 manufacture -> U4 buy link | a listing caption contains the buy link approved; manufacture records the U1 product/buy token; checkout creates one order per provider payment; verified webhook records one sale and creates delivery; refunds include commission/affiliate and are idempotent | `tests/shop/*`, `tests/commerce/*`, `tests/api/checkout.test.ts`, `tests/api/u6-webhook.test.ts` |
| U5 Instagram -> U1/U5/U6 | connect token encrypted and cleared after submit; disconnect destroys ciphertext; webhook HMAC/duplicate/project resolution atomic; comments/DMs are approved before sending; failed publishes are held/reconciled; insights become reach facts | `tests/instagram/*`, `tests/api/u5-webhook.test.ts`, tests/e2e/connection.spec.ts, tests/e2e/disconnected.spec.ts |
| U6 commerce -> U7 learning -> U8 console | sales/refunds/commissions project into weekly/experiment/playbook read models; owner can revert one change; console displays KPI/caps/learning/sales without direct table writes | `tests/learning/*`, `tests/api/u7-learning.test.ts`, `tests/console/u6-read-models.test.ts`, `tests/console/u7-read-models.test.ts` |
| U8 console -> owning units | BFF routes check session -> same-origin -> validation -> ownership before delegating to unit commands; no direct table writes; approve/edit/reject/refund/cap/operation confirmation use exact owning-unit tuple; stale/foreign/unauthorized requests change nothing and spend nothing | `tests/console/*`, `tests/api/u8-console*.test.ts`, `tests/e2e/console-*.spec.ts` |
| U9 operations <-> all units | backup exports all U1–U7 tables transactionally; AES-256-GCM authenticated encryption before artifact write; checksum/manifest verified before any restore write; restore clears `owner_session` before commit, preserves append-only `audit_entry`, verifies row counts/checksums/readiness; failed/corrupt/wrong-key/unauthorized restore changes no business data and writes exactly one failure audit; `/api/ready` reports DB/storage/queue independently and `/api/health` keeps frozen four-key shape; drill refuses production | `tests/ops/*`, `tests/api/ready.test.ts`, `tests/api/health-timeout.test.ts`, untouched `tests/api/health.test.ts` |

## 3. Coverage expectations

- Project-wide Vitest coverage floor from `vitest.config.ts`: **lines >= 80%, statements >= 80%, functions >= 80%, branches >= 75%**. The threshold is global (all measured source under `src/**`, excluding server-rendered page/layout and client component TSX covered by Playwright). U9 does not lower it.
- Each unit's `code-generation-plan.md` Testing Contract records its unit-scoped tests and any NFR verification files; all those files are included in the full suite.
- Browser behavior (keyboard order, focus trapping/return, axe WCAG 2.1 AA, reduced motion, 200% zoom, touch targets, same-origin/no-third-party network, timing) is evidenced only by Playwright in real Chromium, never by Node/DOM-emulator tests.
- Contract tests pin C15/U9 operations method shapes (`tests/ops/c15-contract.test.ts`), C16 readiness/health shapes (`tests/api/ready.test.ts`, `tests/api/health.test.ts`), and project Testing Contract CI guardrails (`tests/ops/ci-contract.test.ts`).

## 4. Manual live-provider checklist (owner, once before real use; not CI)

CI deliberately refuses live credentials. These checks are **not** automated target evidence and do not replace the automated suite; perform them in order only when the owner is ready to go live. Record what you saw and which sentence appeared.

| Step | Action | Correct result |
|---|---|---|
| 1. Start | Copy `.env.example` to `.env.local`, set server secrets, `DATABASE_DRIVER=pglite` or Postgres, `SEED_ON_BOOT=0` for a real install; run `npm run dev` (or deploy the Render free web service). | App starts; `GET /api/health` returns 200 with exactly `{app,db,lastTickAt,version}`; unauthenticated `/console` redirects to `/signin?next=%2Fconsole`. |
| 2. Owner access | Sign in at `/signin`; open `/queue`, `/sales`, `/weekly`, `/settings`, `/console`. | Owner-only pages load; legacy direct sign-in lands on `/queue`; console shows seeded/created projects for an owner, no foreign project data. |
| 3. Model (U3/U4) | Set a real model key in the environment and use **Run now** with a small confirmation. Confirm provider/estimate/benefit/quality preview first. | One run returns one plain sentence; queue shows drafts with caption/hashtags/image/reason; Activity has one line per action; spending stays within caps. Cancel spends nothing. |
| 4. Instagram (U2/U5) | In `/connection` (or console settings), paste the long-lived Meta token and Verify; approve one item for two minutes ahead; wait for the tick. | State `Connected`; token never shown in DOM/storage/log after submit; item publishes once; if disconnected or 401 it is held and banner says why; no token in any log/response. |
| 5. Payments (U6) | Configure Razorpay **test mode** keys; approve a listing; open its `/buy/<token>` link; pay with test card; download product; test refund from provider dashboard and inspect `/sales`. | Buy page shows product/price as text and one pay action; webhook verifies signature; PAID order delivers a file; each download link is use-limited; refund updates totals; missing file shows PAID, NOT DELIVERED first with one-tap deliver. |
| 6. Clock/tick | Run the tick route/worker on schedule (`/api/tick` with `X-Tick-Token`; cloud cron every 5 min) for two ticks. | Heartbeat is current; stopping ticks eventually shows the scheduler banner; resume clears it on next tick. |
| 7. Operations (U9) | Set GitHub/Render secrets `DATABASE_URL`, `BACKUP_ENCRYPTION_KEY` (and optional rotation/version), `APP_ORIGIN`; run `ops-backup.yml` manually or wait for 02:00 IST; run `ops-drill.yml` via owner `workflow_dispatch`; locally set `RESTORE_OWNER_TOKEN`/`RESTORE_CONFIRM`/allowed target and test `node scripts/ops-restore.mjs <snapshotId>` against an isolated target (never production). | Private GitHub Actions artifact contains only encrypted snapshot + safe manifest; artifact name uses IST date; retention keeps 7 daily + 4 weekly; watch opens one deduped `ops-alert`/`backup-missed` issue if missing; drill passes in isolated ephemeral DB and refuses any production target; owner restore refuses wrong token/corrupt/wrong-key with zero business-data change and one `ops.restore_failed` audit row; valid restore clears sessions, verifies tables/readiness and appends `ops.restore_completed`; `/api/ready` returns C16 shape; external monitor configured per `docs/ops-runbook.md`. |
| 8. Install external keep-alive/monitor | Configure free external uptime/cron service (UptimeRobot/cron-job.org free) polling `/api/health` and `/api/ready` <=10 min, 10 s timeout; keep GitHub schedules only backup/watch/drill. | Cold start is reported separately, not counted as data failure; one alert after 3 consecutive post-warmup failures; resolve on recovery; Render free service stays warm within its free allowance. |

## 5. Failure handling

1. Re-run the narrow failing test file/command first and read the assertion sentence; do not lower floors or skip tests.
2. If a failure is in test infrastructure (Playwright config, temp PGlite dirs, generated types, `.env` live flags), fix that scaffolding in-stage and re-run the affected command.
3. If a failure points to generated source or a code-generation approach, record the diagnosis and estimated fix impact in `test-results.md` and follow the AI-DLC failure ladder (loop-back/halt-and-ask under the active Construction Autonomy Mode). Never claim a target `Met` from a failed or skipped check.
