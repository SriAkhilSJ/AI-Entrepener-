# Code Quality Assessment — AI Founder

No build, test run, lint or app start was performed for this assessment.
Everything below is read from source, configuration, migrations and docs.

## Summary

| Dimension | Rating | Evidence |
|---|---|---|
| Naming clarity | Good | Domain terms are literal (`queue_item`, `decision`, `attempt`, `finding`, `publication`, `shop_orphan`, `paid_not_delivered`, `review_item`, `approval`, `authorization`, `commerce_*`, `learning_*`); folder/module names match business capabilities; every module carries a "why" header |
| Function size | Fair | Many single-purpose functions, but large service files and long functions exist: `reviewDesk.ts` ~2,102 lines, `commerce/repo.ts` ~1,758, `contentRepo.ts` ~1,661, `ledger.ts` ~1,610, `learning/repo.ts` ~1,580, `dm.ts` ~1,395, `refund.ts` ~1,278, `publication.ts` ~1,160, `provider/operations.ts` ~1,114; no enforced size convention |
| Error handling | Good | Closed error code sets per unit + plain sentences; `Result<T, Failure>` in legacy/shared; guards/origin/session before body parse; fail-closed pause/rules/publish outcomes; audit write failures roll back mutations; refunds reconcile with explicit owner resolution; only rare catch-and-continue paths (documented) |
| Test presence | Good | 224 `*.test.ts`/`*.spec.ts` files (242 TS files in `tests/`), 15 Playwright specs, PGlite applied migrations + deterministic fixtures, 80%/80%/80%/75% coverage thresholds, axe accessibility scans, no-live-provider guards, security no-secrets test, ops contract tests |
| Duplication | Fair | Two full generations coexist (legacy 34-table schema/units vs newer 64-table units), duplicate route concepts (`/api/webhook/*` vs `/api/webhooks/*`, `/api/connection` vs `/api/instagram`, `/api/queue` vs `/api/review`, `/api/settings` vs `/api/console/settings`), duplicated price ladder/IST offsets/approval semantics across generations; repetition also deliberate (test fixtures, plain sentences) |
| Dead code / unused surface | Fair | `@noble/hashes` declared but unused; unread `.env.example` legacy vars; stale TODO header in `media/storage.ts:73`; one-off `scripts/quality-probe.mjs`; static `demo/index.html`; `fix-aidlc-console-flash.ps1` is AI-DLC tooling at root |
| Documentation | Good | `README.md` 752 lines covers legacy foundation + new units through u6; `docs/ops-runbook.md` covers U9; extensive module/route doc comments; no OpenAPI, no ADR folder/CONTRIBUTING in-repo; README does not cover U7/U8/U9 |
| Type safety | Good | `strict` + `noUncheckedIndexedAccess`; branded `OwnerSession` and `ProjectId`; zod boundaries; DB handle casts are localized (`as unknown as Db` in `src/db/client.ts`); one `eslint-disable` for hooks deps |
| Security posture | Good with one edge-config caveat | Raw-body HMAC before parse on webhooks; signed/encrypted secrets; no token/secret/PII logs; strict CSP-like `react/no-danger` ban; closed rate limits; caveat: `middleware.ts` `PUBLIC_API` does not cover `/api/webhooks/*` or the newer `/api/*/tick` paths (would 403 without `Origin`) |

## Test coverage (read, not run)

- **Unit/integration**: `vitest run` → `tests/**/*.test.ts` in node environment,
  single fork, `tests/setup.ts` builds PGlite from all `drizzle/*.sql` and
  reseeds deterministic fixtures before each test; `freshDb` clears new unit
  tables in FK-safe order.
- **Coverage floor** (`vitest.config.ts`): v8 provider; thresholds lines 80,
  statements 80, functions 80, branches 75; reporters text/text-summary/
  json-summary in `./coverage`. Denominator includes routes, services,
  repositories, queue/rules/facts/clock/auth/workspace/voice/mind/shop/face and
  new units; excludes `src/app/**/page.tsx`, `layout.tsx`, all
  `src/app/**/*.tsx`, `src/middleware.ts`, `src/ui/**`, `src/db/seed.ts`,
  `*.d.ts`.
- **Suites by directory** (count of `*.test.ts`/`*.spec.ts`): `tests/api` 34,
  `tests/commerce` 16, `tests/ops` 16, `tests/console` 17, `tests/ledger` 14,
  `tests/mind` 12, `tests/shop` 12, `tests/learning` 10, `tests/brain` 9,
  `tests/content` 8, `tests/instagram` 9, `tests/voice` 7 (+`platform` 3),
  `tests/face` 5, `tests/facts` 3, `tests/jobs` 3, `tests/media` 3,
  `tests/provider` 3, `tests/db` 3, `tests/queue` 5, `tests/e2e` 15,
  `tests/audit`/`auth`/`chronicle`/`reconcile`/`recovery`/`rules`/`security`/
  `session`/`shared`/`tenancy`/`workspace` 1 each, `tests/queue` etc. Total
  **224 test/spec files** plus helpers/fixtures = **242 TS files** under `tests/`.
  Grep counts observed: ~1,854 `it(`/`test(` occurrences, >9,000 `expect(`
  occurrences (not executed).
- **Browser suite** (`playwright.config.ts`): `tests/e2e` with 15 `.spec.ts`
  files; three projects/servers — seeded (3100), empty-install (3101,
  `SEED_EMPTY_INSTALL=1`), console (3102, `SEED_CONSOLE_FIXTURE=1`); one worker,
  retries 0, 60 s timeout, axe-core scans, console accessibility spec;
  `npm run test:e2e` lists 14 specs and omits `tests/e2e/first-paint.spec.ts`
  (runs only when Playwright invoked directly).
- **Other gates**: `npm run test:shop:no-live` refuses live provider flags/clients;
  CI workflow separately refuses live provider env flags and credential names;
  `scripts/console-budget.mjs` JS budget gate; `scripts/console-timing.mjs`
  production timing gate; security suite `tests/security/no-secrets.test.ts`;
  tenancy isolation suite; ledger concurrency/reserve/settle/expiry suites;
  ops backup/restore/drill/monitor/contract suites.
- **Gaps observed from source**: `npm run test:unit` enumerates only legacy/older
  folders (new unit folders excluded from that script though included in
  `npm test`/coverage); `first-paint.spec.ts` omitted from `test:e2e`; middleware
  tests do not appear to assert `PUBLIC_API` coverage for `/api/webhooks/*` or
  `/api/*/tick`; no static dependency/audit step (`npm audit`, SCA/SAST) in CI.

## Linting, formatting and type checking

- **ESLint 9 flat config** (`eslint.config.mjs`): `next/core-web-vitals` +
  `next/typescript`; `no-console` (`error`, allow `info`/`warn`/`error`) waived
  for `src/shared/logger.ts` and `scripts/**/*.mjs`; `react/no-danger`,
  `react/no-danger-with-children` errors; tests disable
  `@typescript-eslint/no-explicit-any` and `no-non-null-assertion`; ignores
  `.next`, `node_modules`, `coverage`, `drizzle`, playwright-report,
  test-results, `next-env.d.ts`, AI-DLC trees, `demo/`.
- **No formatter configured** (no Prettier/Biome config or format script).
- **Type check**: `tsc --noEmit`, strict + `noUncheckedIndexedAccess` +
  `noImplicitOverride` + `noFallthroughCasesInSwitch`; run first in CI.
- **Markers found**: one `TODO(u2-runtime)` comment at
  `src/foundation/media/storage.ts:73` (implementation now present below it; the
  file header still calls the adapter a deliberate stub); one
  `eslint-disable-next-line react-hooks/exhaustive-deps` at
  `src/components/console/islands.tsx:450`. No `FIXME`/`HACK`/`XXX` markers
  found in `src/`.

## CI/CD

- `.github/workflows/ci.yml`: one job on push `main`, pull requests and manual
  dispatch; `ubuntu-latest`, 30-minute timeout; checkout, Node 22 + npm cache,
  `npm ci`, Playwright chromium install; step refusing live provider flags
  (`RAZORPAY_LIVE`, `INSTAGRAM_LIVE`, `MODEL_LIVE`) and credential env names
  (`RAZORPAY_*`, `INSTAGRAM_ACCESS_TOKEN`, `META_ACCESS_TOKEN`, `MODEL_API_KEY`,
  `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`); `npm run test:shop:no-live`;
  `npm run ci` (typecheck → lint → shop guard → coverage → build → console
  budget → e2e → console timing); uploads coverage summary + test-results
  evidence for 7 days; concurrency cancels superseded runs; `permissions:
  contents: read`.
- `.github/workflows/ops-backup.yml`: scheduled 20:30 UTC daily encrypted backup
  (plus Sunday weekly artifact) and 22:30 UTC missed-backup watch; GitHub
  artifact retention 7/30 days; issues write for deduped alerts; uses secrets
  `DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, optional key version/rotations,
  `GITHUB_TOKEN`.
- `.github/workflows/ops-drill.yml`: Sunday 21:30 UTC + `workflow_dispatch`;
  downloads `backup-*` artifacts; isolated restore drill with production target
  refusal; issues write.
- **No deployment workflow** in `.github/workflows/`; `docs/ops-runbook.md`
  describes Render free web service deploy on merge to `main`, external free
  uptime monitor, smoke checks and rollback via dashboard redeploy.
- **Branch protection / PR review / dependency audit / CodeQL** not visible in
  repo files.

## Documentation quality

- `README.md` (752 lines): product manual for the legacy screens, connection,
  daily run/weekly/stop-loss, shop, dashboard/export, local setup, commands,
  unit-scoped commands, runtime/provider/ledger, Brain (u3), content pipeline
  (u4), Instagram (u5), commerce (u6), architecture layout and deviations. Does
  **not** describe U7 learning, U8 console, U9 operations (those live in module
  headers, route comments and `docs/ops-runbook.md`).
- `docs/ops-runbook.md`: owner prerequisites, scheduled backups/watch, restore
  drill, owner-only local restore, monitoring/readiness, closed events/audit/
  privacy rules, deployment/smoke/rollback, quotas/cost.
- Module headers consistently state purpose, invariants and rule references
  (`BR*`, `NFR*`, `C*`, `R1–R7`); route files document auth, inputs, effects.
- No OpenAPI/Swagger, ADR directory, CONTRIBUTING or API reference generated in
  the repo (API docs here are reverse-engineered). `AGENTS.md`/`aidlc/`/`.aidlc/`
  are AI-DLC tooling, not application docs.

## Technical debt signals

| # | Signal | Location | Impact |
|---|---|---|---|
| 1 | **Dual-generation codebase** — legacy single-owner five-unit stack and newer project-scoped u1–u9 stack coexist and both are live/tested; 98 tables across two schema families, parallel route concepts (`/api/webhook/*` vs `/api/webhooks/*`, `/api/connection` vs `/api/instagram`, `/api/settings` vs `/api/console/settings`, `/api/queue` vs `/api/review`) | `src/db/schema.ts`, `src/foundation/{workspace,queue,...}` vs `src/foundation/{db,audit,...}`; `src/app/**` | Onboarding and regression risk; duplicated business concepts/UI; unclear single source of truth for new features |
| 2 | **Middleware `PUBLIC_API` gap for new external POST routes** — `PUBLIC_API` contains `/api/webhook` and `/api/tick`, checked by exact/prefix+`/` (`middleware.ts:34,44-46`); `/api/webhooks/payment`, `/api/webhooks/instagram`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` do not match, so the write-origin check (`middleware.ts:55-71`) would return 403 for provider/scheduler callers without `Origin` | `src/middleware.ts:34-71` | Production outage risk for signed webhooks and dedicated ticks unless exempted; also worth confirming with unit tests/integration |
| 3 | **Migration metadata drift** — 15 SQL migrations through `0013_u2_operation_confirmation.sql`, two `0001_*` files (`0001_voice.sql`, `0001_u1_foundation.sql`), Drizzle snapshots only through `0006_snapshot.json`; PGlite applies concatenated sorted SQL while production uses `drizzle-kit migrate` | `drizzle/`, `drizzle/meta/_journal.json`, `src/db/client.ts:57-75` | Risk of schema divergence/migration generation confusion; snapshot-based tooling cannot represent tables after 0006 |
| 4 | **Documentation/script drift** — README stops at U6; `test:unit` omits newer unit test folders; `test:e2e` omits `first-paint.spec.ts`; stale `TODO` and "stub" header in `media/storage.ts` despite implemented adapter | `README.md`, `package.json` scripts, `src/foundation/media/storage.ts:9-11,70-77` | Misleading contributor docs; some tests not run by named scripts |
| 5 | **Unused dependencies / env surface** — `@noble/hashes` declared but unimported; `OWNER_EMAIL`, `INSTAGRAM_CLIENT_ID/SECRET/TOKEN_ENCRYPTION_KEY`, `PAYMENT_PROVIDER/KEY/WEBHOOK_SECRET`, `MODEL_BASE_URL/NAME/KEY` appear in `.env.example` but not read in `src/` | `package.json`, `.env.example` | Install weight and confusing configuration surface |
| 6 | **Legacy production provisioning** — `src/db/seed.ts` refuses `NODE_ENV=production` and is the only writer of the legacy `account` row found; `OWNER_EMAIL` is unread; new owner sessions/projects depend on an existing account row | `src/db/seed.ts`, `src/db/client.ts`, `.env.example` | A clean production deploy needs an accounted provisioning path; release-blocking risk for fresh installs |
| 7 | **Global mutable test seams / in-process singletons** — exported `__setReadyChecksForTest` (`api/ready/route.ts:14`), `setHealthTimeoutMsForTest` (`operations/health-config.ts`), legacy registry, global DB holder, `readInFlight`, `set*Factory` seams | `src/app/api/ready/route.ts`, `foundation/operations/health-config.ts`, legacy modules | Safe for single-fork tests/single process; problematic for parallel workers or multi-instance deployment |
| 8 | **Rate limiter race and client-keyed buckets** — `checkRateLimit` selects, then inserts/updates in separate statements; bucket uses client address header | `src/foundation/auth/rate-limit.ts:25-65`, `auth/request.ts` | Concurrent requests can exceed limits; forged forwarding header shifts bucket absent trusted proxy |
| 9 | **Large modules/monolith files** — top source files 1,100–2,100 lines (`reviewDesk.ts`, `commerce/repo.ts`, `components/console/islands.tsx`, `contentRepo.ts`, `ledger.ts`, `learning/repo.ts`, `dm.ts`, `refund.ts`, `publication.ts`, `provider/operations.ts`) | paths above | Harder review/testing; big client island bundle for console |
| 10 | **Possible screen-load external calls in legacy `/sales`** — prior architecture note: `retryPendingFacts` / `reconcilePayments` on render (provider call coupled to page load) | `src/app/sales/page.tsx` | Page latency and provider budget coupling |
| 11 | **Legacy seed/rate-limit/secret coupling** — new units reuse legacy `auth/request.ts`, `auth/session.ts` cookie helpers, `auth/rate-limit.ts`, and legacy `account`/`session` tables for login; sessions are mirrored into `owner_session` | `src/foundation/auth/*`, `src/foundation/auth/owner-session.ts` | Two session models sharing one cookie; changes to legacy auth affect both generations |
| 12 | **One-off / non-product files in repo** — `scripts/quality-probe.mjs` reads `.env` and calls the live model; `demo/index.html` 35 KB static demo; `fix-aidlc-console-flash.ps1` AI-DLC/opencode Windows helper | `scripts/`, `demo/`, root | Stray live spend risk; repository noise; not linted/built |
| 13 | **No formatter / no static analysis or dependency audit in CI** — ESLint + tsc only; no Prettier/Biome, no `npm audit`/SCA/SAST workflow | `eslint.config.mjs`, `.github/workflows/ci.yml` | Style consistency by hand; supply-chain/vulnerability checks manual |
| 14 | **Test fixture secrets in repo** — fixed fixture secrets in `tests/setup.ts` and `playwright.config.ts`, legacy seed password refused in production | `tests/setup.ts:31-44`, `playwright.config.ts:41-61`, `src/db/seed.ts` | Acceptable test fixtures; must never be reused as production env values |
| 15 | **Closed error code duplication** — each unit has its own error class/code list and console/route wrappers map codes to HTTP status | `commerce/errors.ts`, `content/contentRepo.ts`, `learning/errors.ts`, `instagram/errors.ts`, `console/errors.ts`, `api/*/shared.ts` | Many status maps to keep in sync; new codes need updates in multiple maps |

## Notes on scan constraints

- No build/test/lint/app start was executed (scan-only brief).
- Real `.env`/`.env.local` files were not opened; only `.env.example` and test
  configuration were read.
- AI-DLC tooling trees and build outputs/dependency folders/caches were skipped.
- Findings are source-read observations; the middleware `PUBLIC_API` and
  provisioning points should be confirmed by the requirement/design stages before
  relying on them in production.
