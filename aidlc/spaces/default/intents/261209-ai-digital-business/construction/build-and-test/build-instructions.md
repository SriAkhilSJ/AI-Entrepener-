# Build Instructions — AI Entrepreneur v1

This is the single deployable application at the workspace root (Next.js 15 App Router + React 19 + TypeScript, Node 22+). U1–U9 all build in this one project. It uses no paid service, no new runtime dependency after U9, and no external database service for tests or local development.

## Prerequisites

| Thing | Version | Notes |
|---|---|---|
| Node.js | 22+ (project engine `>=22`; CI pins 22) | `node --version` |
| npm | 10+ (lockfile v3) | `npm ci` installs the pinned tree |
| Chromium for Playwright | installed by `npx playwright install chromium` (CI uses `--with-deps chromium`) | needed only for `npm run test:e2e` and the console timing gate |
| Postgres | optional | Tests and local dev use in-process PGlite (`DATABASE_DRIVER=pglite`). Production uses `DATABASE_URL`. |

No Docker, paid hosting, paid database, or paid monitoring is required.

## Install

```bash
npm ci
npx playwright install chromium        # once per machine for browser tests
```

`package.json` and `package-lock.json` are the source of truth. Do not add a runtime dependency for a build fix.

## Environment setup

Tests and local development need no hand-written secrets file. `tests/setup.ts` and `playwright.config.ts` set deterministic test-only values (`DATABASE_DRIVER=pglite`, fake session/tick tokens, a fixed `DATA_KEY_V1`, test-only `TOKEN_ENCRYPTION_KEY`, and fake R2 origin). The browser suite explicitly pins `INSTAGRAM_LIVE=0`, `MODEL_LIVE=0` and `RAZORPAY_LIVE=0` so a developer's local `.env` cannot turn browser tests into live calls.

For a local app run, copy `.env.example` to `.env.local` and fill the required server variables:

| Variable | Purpose |
|---|---|
| `DATABASE_DRIVER=pglite` + optional `PGLITE_DATA_DIR` | zero-service local database; use `DATABASE_URL` for Postgres |
| `SESSION_SECRET`, `TICK_SECRET`, `APP_ORIGIN` | owner session signing, tick authentication, origin/CSRF checks |
| `DATA_KEY_V1` | U1 encryption key for U1-owned secrets |
| `TOKEN_ENCRYPTION_KEY` | U2/U5 Instagram token encryption key |
| `PRODUCT_STORE_DIR` | local product-file store for local dev/e2e |
| `SEED_ON_BOOT=1` | seed the known demo owner/projects for local dev only (refused in production; fixtures are test-only) |
| `BACKUP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY_VERSION` | U9 backup encryption key material — secret stores only; never commit, log, or bake into artifacts |
| `RESTORE_OWNER_TOKEN` / `RESTORE_OWNER_TOKEN_HASH` | owner-local restore authorization only; never place in GitHub/Render secrets |

Keep `INSTAGRAM_LIVE`, `MODEL_LIVE`, and `RAZORPAY_LIVE` unset (or `0`) unless deliberately exercising real providers. CI has an explicit check refusing `RAZORPAY_LIVE` and any Razorpay key. Never commit `.env`, `.env.local`, keys, or tokens.

## Build commands

```bash
npm run typecheck     # tsc --noEmit
npm run lint          # eslint . (0 errors expected; existing warnings do not fail)
npm run build         # next build (production output in .next)
```

`npm run build` does not require a database: pages and routes are dynamic/request-time. It must include `/api/health`, `/api/ready`, `/api/console/*`, `/console*`, `/queue`, `/sales`, `/weekly`, `/buy/[token]`, `/go/[token]`, `/download/[token]` and the webhook routes.

## Verification steps

The authorised one-command gate is:

```bash
npm run ci
```

It runs, in order:

1. `npm run typecheck`
2. `npm run lint`
3. `npm run test:shop:no-live` — 21 live-payment-refusal tests
4. `npm run test:coverage` — full Vitest suite on PGlite with global coverage floors (lines/statements/functions >= 80%, branches >= 75%)
5. `npm run build`
6. `node scripts/console-budget.mjs` — console First Load JS <= 180 KB gzip
7. `npm run test:e2e` — Playwright real-Chromium suite across the seeded, empty-install and console servers (ports 3100, 3101, 3102)
8. `npm run test:perf:console` — production-build console timing gate on port 3200 (cold start report, then 3 warm-ups + 20 samples per route, shell/portfolio p95 <= 2000 ms, portfolio strict `< 2000 ms`)

A green `npm run ci` (exit 0) is the Build and Test gate. Targeted runs during diagnosis may use `npx vitest run <paths>`, `npx playwright test <spec>`, `node scripts/console-budget.mjs`, and `node scripts/console-timing.mjs`.

## Build and e2e infrastructure notes

- **PGlite data directories:** every e2e server and test fixture uses a unique directory under the OS temp root (`os.tmpdir()/ai-founder-e2e/...`) or a fresh `test-results` directory. Do not place PGlite data under Playwright's cleaned `test-results` tree for a reusable server; migrations are not idempotent on a stale half-created directory.
- **Separate Next build directories:** the three Playwright dev servers use `coverage/.next-e2e`, `coverage/.next-e2e-console` and `coverage/.next-e2e-empty`; the production build for `test:perf:console` stays in `.next`. This prevents `next dev` from overwriting the production build the timing gate serves.
- **Generated Next types:** `tsconfig.json` excludes the three `coverage/.next-e2e*` directories so stale generated route types cannot break `tsc --noEmit` on a repeat local CI run.
- **Browser environment:** Playwright sets live flags to `0`; do not run browser tests with a developer `.env` that enables live flags.
- **Console fixture:** `SEED_CONSOLE_FIXTURE=1` (with `SEED_ON_BOOT=1`) is test-only and refused in production; it seeds four console projects and deterministic fixtures including approvals, studio render failure and settings data.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `typecheck` reports errors only under `coverage/.next-e2e-*` | Confirm `tsconfig.json` still excludes `coverage/.next-e2e*`; delete stale `.tsbuildinfo` if needed (`tsconfig.tsbuildinfo`). |
| Playwright server times out waiting for `/api/health` | Ports 3100/3101/3102 may still be held by a previous run; clear stale node processes, and make sure PGlite directories are fresh (each run uses a unique `E2E_RUN_ID`). |
| `a build that cannot reach Instagram` e2e fails | `INSTAGRAM_LIVE` is set in the shell/.env; Playwright sets it to `0` explicitly — check no override is exported in the parent environment. |
| `Production timing server did not become healthy` in `test:perf:console` | Run `npm run build` first and ensure the e2e dev servers did not write to `.next` (they must use their own `NEXT_DIST_DIR`). Port 3200 must be free. |
| `console budget` exceeds 180 KB gzip | Check that no chart/icon/analytics package was added; the console uses inline SVG only. Do not raise the limit to make a build pass. |
| PGlite fails on second boot | A reused data directory is being pointed at; remove it or use a unique directory. |
| A live provider is unexpectedly called | Unset `INSTAGRAM_LIVE`, `MODEL_LIVE`, `RAZORPAY_LIVE` and provider keys; tests must use stubs. |
