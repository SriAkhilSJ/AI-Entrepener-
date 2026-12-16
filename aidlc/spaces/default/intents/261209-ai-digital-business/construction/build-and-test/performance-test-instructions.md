# Performance Test Instructions — AI Entrepreneur v1

All performance targets are measured from the approved NFR requirements and design artifacts across U1–U9. Numbers are floors/budgets, not aspirations; a build that misses one is a failure, and limits must not be raised to make a run pass.

## 1. Budgets and where each is proved

| Target | Budget | Proof / command |
|---|---|---|
| Dashboard usable on a phone | money figure in DOM within 3 s on throttled mobile | `tests/e2e/dashboard.spec.ts` (Playwright Chromium, real browser, production/dev server with seed); `npm run test:e2e` |
| Buy page renders | 2 s on mobile | `tests/e2e/buy.spec.ts` (Chromium); `npm run test:e2e` |
| Publish happens within | 5 min of approved time (one tick) | `tests/clock/tick.test.ts`; also `tests/voice/publish.test.ts` |
| One model call | 45 s timeout | `tests/mind/run.test.ts` with hanging stub |
| One run | typical <= 3 min, hard stop 50 min | `tests/mind/run.test.ts` |
| Weekly read | analysis <= 20 s for 200 posts/52 weeks; screen <= 3 s | `tests/mind/weekly.test.ts`, `tests/e2e/weekly.spec.ts` |
| One read pass | <= 30 s for 20 posts; platform call 20 s; publish path <= 45 s | `tests/voice/read.test.ts`, `tests/voice/publish.test.ts`, `tests/clock/tick.test.ts` |
| Sales screen | <= 2 s for 500 sales | `tests/face/dashboard.test.ts`, `tests/e2e/sales.spec.ts` |
| Tick maintenance | <= 2 s at 10 queue items | `tests/clock/tick.test.ts` |
| Console portfolio screen | warm p95 < 2 s (strict) on production build with seeded 4-project fixture, Chromium 1280x800, 3 warm-ups + 20 samples after cold-start report | `node scripts/console-timing.mjs` / `npm run test:perf:console` |
| Every console screen | warm p95 <= 2 s; shell/status visible; no blank frozen screen | `node scripts/console-timing.mjs` measures `/console`, `/console/approvals`, `/console/settings`, `/console/projects/:id/brain`, `/studio`, `/projects/:id` |
| Console First Load JS | <= 180 KB gzip; no chart/external font/script/icon/analytics dependency | `node scripts/console-budget.mjs` (inside `npm run ci`) |
| NFR41.3–41.8 interaction/a11y/parallel-read/modal budgets | visible busy/status, immediate feedback, focus/keyboard, axe, 200% zoom, touch targets, reduced motion, parallel bounded reads | `tests/console/*`, `tests/api/u8-console-nfr.test.ts`, `tests/e2e/console-accessibility.spec.ts` and other `tests/e2e/console-*.spec.ts` (real Chromium) |
| U9 health/readiness/backup/restore/drill/ops budget | health <=500 ms warm p95; ready <=2000 ms warm p95; backup <=10 min p95 / 30 min hard timeout; restore/drill <=30 min; monitor <=10 min / 3 failures / resolve; CI <=30 min | `tests/api/ready.test.ts`, `tests/ops/backup.test.ts`, `tests/ops/restore.test.ts`, `tests/ops/drill.test.ts`, `tests/ops/monitor.test.ts`, `tests/ops/ci-contract.test.ts` |
| Unit timing/NFR tests (U1–U9) | each unit's `nfr-verification.test.ts` / timing tests | included in `npm run test:coverage` |

## 2. How to run

```bash
npm run test:e2e                 # real Chromium e2e, including dashboard/buy/console accessibility
node scripts/console-budget.mjs  # after npm run build
npm run test:perf:console        # after npm run build; starts production server on 3200
npm run test:coverage            # unit/integration incl. NFR timing tests
```

The console timing gate is part of `npm run ci` **after** `npm run build` and `npm run test:e2e`; the Playwright dev servers use separate `NEXT_DIST_DIR` directories so they do not overwrite the production `.next` build that `next start` serves.

### Console timing gate protocol (NFR41.1/41.2)

- Build the app with `npm run build`; `scripts/console-timing.mjs` starts `npm run start -- -p 3200` with an isolated PGlite directory, deterministic test-only console fixture (`SEED_ON_BOOT=1`, `SEED_CONSOLE_FIXTURE=1`, `CONSOLE_TIMING_FIXTURE=1`) and a fixed test session/token key set.
- Sign in as the seeded owner, read a real seeded project UUID from `/api/projects`, and visit the six console routes in Chromium at 1280x800.
- Count one cold-start navigation separately (reported, excluded from p95); then 3 warm-up navigations discarded and 20 measured navigations per route. End time is when `console-shell-ready` (and `portfolio-ready` on `/console`) is visible.
- Pass criteria: `/console` p95 **strictly `< 2000 ms`**; every other route p95 **`<= 2000 ms`**. Last measured values from the Build and Test run are in `test-results.md`.

## 3. What is not measured here

| Not measured | Why | Where it is handled instead |
|---|---|---|
| Real Instagram/Meta API latency | external system; tests use a stub with explicit timeouts and error mapping | manual live checklist (integration-test-instructions.md §4) |
| Real Razorpay latency | real payment calls forbidden in CI; provider client has a 10 s timeout and stub tests | manual test-mode checklist |
| Real model/LLM latency | would spend owner money on every CI run; 45 s timeout + stub | owner live run / manual checklist |
| Render free host warm/cold latency | no deployed credentials in this local CI; free host sleeps when idle | deployment smoke/monitoring runbook (`docs/ops-runbook.md`); local production-build timing gate is the automated evidence |
| True Postgres multi-connection throughput | tests run in-process PGlite | production Postgres verification note in runbook; no synthetic claim |

Never present a Node/DOM-emulator timing test as browser rendering evidence; browser budgets above are named with Playwright Chromium where applicable.
