# Developer Code Scan — AI Founder (AI-Digital-Marketing-Money-Machine)

## Developer Code Scan Results

Scan mode: full rescan of the unrecorded project-root repository at commit
`6d8fcd34812738db8c583d1013a25d07ca41b70f`, scan-only (no build, test or
program was run). AI-DLC install/tooling, build output, dependency folders,
caches and real `.env` files were not opened.

### Scan Coverage
- **Analyzed deeply**:
  - Root configuration and docs: `package.json`, `package-lock.json` (resolved versions), `tsconfig.json`, `next.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `drizzle.config.ts`, `.env.example`, `README.md`, `docs/ops-runbook.md`, `.github/workflows/ci.yml`, `.github/workflows/ops-backup.yml`, `.github/workflows/ops-drill.yml`, `.gitignore`
  - `src/shared/` (`result.ts`, `errors.ts`, `env.ts`, `logger.ts`, `schemas.ts`, `contracts/v1.ts`)
  - `src/db/` (`schema.ts`, `client.ts`, `indexes.ts`, `seed*.ts` headers) and `src/middleware.ts`
  - Current unit stack under `src/foundation/`: `db/` (schema, client, tenancy, u2–u7 schema files), `audit/`, `auth/` (owner-session, owner-profile, guard, password, rate-limit, request, session), `session/`, `secret/`, `project/`, `connection/`, `ledger/`, `jobs/`, `provider/` (hub, selection, clients, operations, types), `media/`, `reconcile/`, `recovery/`, `brain/`, `content/`, `instagram/`, `commerce/`, `learning/`, `console/`, `operations/`
  - Retired / legacy unit stack under `src/foundation/`: `workspace/`, `queue/`, `rules/`, `facts/`, `clock/`, `chronicle/`, `voice/`, `mind/`, `shop/`, `face/` (module headers, exports and key control paths; full files for `queue/states.ts`, `rules/rules.ts`, `clock/tick.ts` exports, `facts/fold.ts` header, etc.)
  - `src/app/` (19 page/layout files, 78 `route.ts` files, client components, `blocks.tsx`, `go/[token]/route.ts`), `src/components/console/` (`shell.tsx`, `primitives.tsx`, `screens.tsx`, `islands.tsx` exports/structure), `src/ui/`
  - `drizzle/` migration file names and `meta/_journal.json`; `tests/setup.ts` and the test directory inventory
- **Skimmed only**:
  - `tests/**` individual test bodies (suite layout, setup/fixtures mechanism, counts and key assertions were read; not every test case)
  - `scripts/*.mjs` bodies (headers and documented behaviour via `docs/ops-runbook.md`; `scripts/quality-probe.mjs` and console budget/timing gates noted)
  - `drizzle/*.sql` bodies and `drizzle/meta/*_snapshot.json` (names/journal read; SQL not line-by-line)
  - `demo/index.html` (static design demo)
  - Large console client views and legacy unit internals beyond headers/entry points (`components/console/islands.tsx`, `screens.tsx`, legacy `mind/`, `voice/`, `shop/`)
- **Left out** (not opened; skipped per "What to Skip" / brief):
  - `.next/`
  - `node_modules/`
  - `coverage/`
  - `test-results/`
  - `tsconfig.tsbuildinfo`
  - `next-env.d.ts`
  - `.pglite-data/`
  - `.product-store/`
  - `.image-store/`
  - `.aidlc-scratch/`
  - `.qodo/`
  - `.gstack/`
  - `.env`, `.env.local` (real secrets)
  - `.aidlc/`, `.opencode/`, `aidlc/` workspace and AI-DLC-marked sections of `AGENTS.md` / `.gitignore` / `opencode.json` / `aidlc.settings.local.json` / `fix-aidlc-console-flash.ps1` (AI-DLC/opencode tooling)
  - `.git/`

### Packages Found
- `ai-founder` (single package, private, `"type": "module"`) — application + foundation library — TypeScript / Next.js — one-owner Instagram business automation with a newer project-scoped multi-unit console stack; one deployable, no workspaces/monorepo.

### Build System
- **Type**: npm (lockfile v3) with Next.js 15 App Router build, TypeScript `tsc --noEmit`, Drizzle Kit migrations, Vitest unit/integration suite, Playwright browser suite, ESLint 9 flat config.
- **Config Files**: `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `drizzle.config.ts`.
- **Build Dependencies**: Single package; no internal workspace packages. Dependency direction: `src/app/**` (pages, route handlers, client components) → `src/foundation/{unit}/**` and `src/components/console/**` → `src/foundation/db`, `src/shared`, `src/db`; `scripts/*.mjs` are standalone Node ESM scripts (U9 ops, console budget/timing); tests import `src/**` and use PGlite with migrations from `drizzle/`. `npm run ci` chains: `typecheck → lint → test:shop:no-live → test:coverage → build → node scripts/console-budget.mjs → test:e2e → test:perf:console`.

### APIs Discovered
- **HTTP route handlers (Next.js App Router)**: 78 `route.ts` files, 99 method handlers under `src/app/api/**` plus `src/app/go/[token]/route.ts`.
  - Legacy/access-gate owner routes (old `requireOwner`): `POST /api/queue`, `GET/POST /api/settings`, `POST /api/run`, `GET/POST/DELETE /api/connection`, `POST /api/plan-change`, `POST /api/deliver`, `GET /api/export`, `POST /api/auth` (public sign-in/out).
  - New u1 session routes (`guard()` / `ownerFromRequest`): `GET/POST /api/projects`, `/api/projects/[id]/{audit,lifecycle,secrets,settings}`, `GET/POST /api/jobs`, `GET/POST /api/brain`, `GET/POST /api/content`, `GET/POST /api/review`, `GET/POST /api/instagram`.
  - U6 commerce owner routes: 15 endpoints under `/api/commerce/*`; U7 learning owner routes: 9 endpoints under `/api/learning/*`; U8 console BFF: 22 `POST /api/console/*` routes.
  - Public/token/signature routes: `GET /api/health`, `GET /api/ready`, `POST /api/auth`, `POST /api/checkout`, `POST /api/buy/[token]/checkout`, `GET /api/download/[token]`, `GET /api/commerce/delivery/[deliveryId]`, `GET /go/[token]`, `POST /api/webhook/payment`, `POST /api/webhook/refund`, `POST /api/webhooks/payment`, `POST /api/webhooks/instagram`.
  - Tick-token routes: `POST /api/tick`, `POST /api/instagram/tick`, `POST /api/commerce/tick`, `POST /api/learning/tick`.
- **Server-rendered pages**: 19 `page.tsx`/`layout.tsx` files — legacy `/`, `/signin`, `/setup`, `/queue`, `/activity`, `/weekly`, `/sales`, `/settings`, `/connection`, `/buy/[token]`, `/download/[token]`; console `/console`, `/console/approvals`, `/console/projects/[projectId]`, `/console/projects/[projectId]/brain`, `/console/projects/[projectId]/studio`, `/console/settings`.
- **Database schema**: 98 `pgTable` declarations across two schema generations (`src/db/schema.ts` 34 tables / 27 enums; `src/foundation/db/schema.ts` 7 tables; `u2` 15; `u3` 7; `u4` 7; `u5` 6; `u6` 15; `u7` 7).

### Frameworks & Libraries
- `next` ^15.5.7 (resolved 15.5.29) — App Router, server components, route handlers, edge middleware.
- `react` / `react-dom` ^19.2.0 (resolved 19.3.1) — UI.
- `drizzle-orm` ^0.44.7 + `drizzle-kit` ^0.31.6 (resolved 0.31.11) — schema/query/migrations.
- `pg` ^8.16.3 (resolved 8.23.1) — production Postgres pool.
- `@electric-sql/pglite` ^0.3.13 (resolved 0.3.16) — in-process Postgres for tests/e2e.
- `zod` ^3.25.76 — boundary validation.
- `@node-rs/argon2` ^2.2.2 — argon2id password hashing.
- `@noble/hashes` ^1.8.0 (resolved 1.8.2) — declared but not imported anywhere in `src/` (dead dependency).
- `h264-mp4-encoder` ^1.0.12 — WASM H.264 MP4 rendering for reels.
- Dev: `typescript` ^5.9.3, `vitest` ^3.2.4 (3.2.7), `@vitest/coverage-v8` 3.2.7, `@playwright/test` ^1.56.1 (1.65.2), `axe-core` ^4.11.0 (4.14.1), `eslint` ^9.39.1 (9.39.5), `eslint-config-next` 15.5.29.

### Test Coverage
- **Test Directories**: `tests/api`, `tests/audit`, `tests/auth`, `tests/brain`, `tests/chronicle`, `tests/clock`, `tests/commerce`, `tests/console`, `tests/content`, `tests/db`, `tests/e2e`, `tests/face`, `tests/facts`, `tests/fixtures`, `tests/instagram`, `tests/jobs`, `tests/learning`, `tests/ledger`, `tests/media`, `tests/mind`, `tests/ops`, `tests/project`, `tests/provider`, `tests/queue`, `tests/reconcile`, `tests/recovery`, `tests/rules`, `tests/secret`, `tests/security`, `tests/session`, `tests/shared`, `tests/shop`, `tests/tenancy`, `tests/voice`, `tests/voice/platform`, `tests/workspace`.
- **Test Frameworks**: Vitest (node environment, single fork, PGlite built from `drizzle/*.sql` and seeded per test via `tests/setup.ts`); Playwright (three projects/servers: seeded 3100, empty-install 3101, console 3102); axe-core accessibility scans.
- **Coverage Config**: present in `vitest.config.ts` — v8 provider, thresholds lines 80 / statements 80 / functions 80 / branches 75; coverage denominator excludes `src/app/**/page.tsx`, `layout.tsx`, all `src/app/**/*.tsx`, `src/middleware.ts`, `src/ui/**`, `src/db/seed.ts`, `*.d.ts`.
- **Counts observed (not run)**: 242 TypeScript files under `tests/` (224 `*.test.ts`/`*.spec.ts`); 15 Playwright `.spec.ts` files; grep counts ~1,854 `it(`/`test(` occurrences and >9,000 `expect(` occurrences.

### Code Quality Indicators
- **Linting**: ESLint 9 flat config at `eslint.config.mjs` (`next/core-web-vitals`, `next/typescript`, `no-console` allow info/warn/error, `react/no-danger`, `react/no-danger-with-children`; waived for `src/shared/logger.ts`, `scripts/**/*.mjs`, tests relaxed for any/non-null). No formatter configured. TypeScript strict with `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`. Source contains one stale `TODO(u2-runtime)` comment (`src/foundation/media/storage.ts:73`) despite the Supabase adapter methods being implemented below it, and one `eslint-disable-next-line react-hooks/exhaustive-deps` (`src/components/console/islands.tsx:450`).
- **CI/CD**: `.github/workflows/ci.yml` (push main / PR / manual; Node 22; `npm ci`; Chromium install; refuses live provider flags/credentials; `npm run test:shop:no-live`; `npm run ci`; uploads coverage/test evidence), `.github/workflows/ops-backup.yml` (daily IST backup + missed-backup watch), `.github/workflows/ops-drill.yml` (weekly restore drill). No deployment workflow file in the repo (Render deploy described in `docs/ops-runbook.md`). No `npm audit`/SAST step observed.
- **Documentation**: `README.md` (752 lines) documents the legacy foundation screens/units and the newer units through u6-commerce (not U7 learning, U8 console, U9 operations); `docs/ops-runbook.md` documents U9; nearly every module carries a "why" header comment and routes have doc comments; no OpenAPI/Swagger, no ADR folder or CONTRIBUTING in-repo.

### Technical Debt Signals
- **Dual-generation codebase**: the retired single-owner "five-unit foundation" (`src/db/schema.ts` 34 tables, `src/foundation/{workspace,queue,rules,facts,clock,chronicle,voice,mind,shop,face}`) still serves legacy screens/APIs and is tested, while the newer project-scoped units u1–u9 (`src/foundation/{db,audit,session,secret,project,connection,ledger,jobs,provider,media,reconcile,recovery,brain,content,instagram,commerce,learning,console,operations}`, `src/foundation/db/*-schema.ts` 64 tables) run beside it. Parallel concepts/routes exist (`/api/webhook/*` vs `/api/webhooks/*`, `/api/connection` vs `/api/instagram`, `/api/settings` vs `/api/console/settings`, `/api/queue` vs `/api/review`, legacy `/`/`/queue` vs `/console`).
- **Middleware public-API allowlist gap**: `src/middleware.ts:34` lists `/api/webhook`, `/api/tick`, etc., and `isPublicApi` checks exact/prefix+`/` (`middleware.ts:44-46`). The newer `/api/webhooks/instagram`, `/api/webhooks/payment`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` do not match `/api/webhook/` or `/api/tick/`, so the edge write-origin check (`middleware.ts:55-71`) would refuse provider/scheduler POSTs that carry no `Origin`. Needs confirmation against tests/deployment and likely a fix.
- **Migration metadata drift**: `drizzle/` has 15 SQL files through `0013_u2_operation_confirmation.sql` (including two `0001_*` files: `0001_voice.sql`, `0001_u1_foundation.sql`), while `drizzle/meta/` snapshots stop at `0006_snapshot.json`; `_journal.json` records the later tags without snapshot files. PGlite applies all `*.sql` concatenated/sorted (`src/db/client.ts:57-75`).
- **Docs/script drift**: README stops at U6 (no U7/U8/U9 section); `package.json` `test:unit` omits newer unit test folders (they still run under `npm test` / `test:coverage`); `test:e2e` lists 14 specs and omits `tests/e2e/first-paint.spec.ts`; `scripts/quality-probe.mjs` is a one-off probe that reads `.env` and can call a live model (not wired to npm scripts); `demo/index.html` is a 35 KB static design demo not built/linted; `fix-aidlc-console-flash.ps1` at root is an AI-DLC/opencode tooling helper.
- **Dead / unused surface**: `@noble/hashes` declared but unused; several `.env.example` variables are legacy/unread (`OWNER_EMAIL`, `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET`, `INSTAGRAM_TOKEN_ENCRYPTION_KEY`, `PAYMENT_PROVIDER`, `PAYMENT_KEY`, `PAYMENT_WEBHOOK_SECRET`, `MODEL_BASE_URL`, `MODEL_NAME`, `MODEL_KEY` not found in `src/`).
- **Global mutable test seams / in-process singletons**: module-level override globals such as `__setReadyChecksForTest` (`src/app/api/ready/route.ts:14`) and `setHealthTimeoutMsForTest` (`src/foundation/operations/health-config.ts`), plus the legacy global registry/DB holder/`readInFlight` singletons.
- **Rate limiter race**: `checkRateLimit` (`src/foundation/auth/rate-limit.ts:25-65`) is a read-then-write sequence on `rate_limit`, not atomic under concurrency; keys come from client address headers.
- **Large modules**: `src/foundation/content/reviewDesk.ts` (~2,102 lines), `src/foundation/commerce/repo.ts` (~1,758), `src/components/console/islands.tsx` (~1,730), `src/foundation/content/contentRepo.ts` (~1,661), `src/foundation/ledger/ledger.ts` (~1,610), `src/foundation/learning/repo.ts` (~1,580), `src/foundation/instagram/dm.ts` (~1,395), `src/foundation/commerce/refund.ts` (~1,278), `src/foundation/instagram/publication.ts` (~1,160), `src/foundation/provider/operations.ts` (~1,114). No file/function-size convention is enforced.
- **Legacy production provisioning gap**: `src/db/seed.ts` refuses `NODE_ENV=production` and is the only writer of the legacy `account` row found; `OWNER_EMAIL` is in `.env.example` but unread in `src/`. (New console project creation and u1 owner sessions depend on an existing account row.)
- **Test seams / fixtures carry fixed credentials**: documented fixture secrets in `tests/setup.ts` and `playwright.config.ts`; the legacy seed's documented owner password is refused in production.

## Handoff Summary
- **Intent-relevant finding**: The repository already implements the capabilities an "AI founder that earns its first rupee from one Instagram business loop" needs, spread across the newer project-scoped unit stack behind `/console` and its APIs — Brain research/strategy/grounded answers/decision records (`src/foundation/brain/researchDesk.ts:1-9`, `strategyMaker.ts`, `brainAsk.ts`, `decisionStore.ts`), Content plans/items/rendering/evaluation/ReviewDesk/ApprovalGate (`src/foundation/content/{contentRepo,renderService,evaluator,reviewDesk,approvalGate}.ts`), Instagram publish/DM/insights/webhook (`src/foundation/instagram/*.ts`), Commerce offers/listings/checkout/delivery/refunds/affiliate/commissions/privacy (`src/foundation/commerce/*.ts`), Learning metrics/playbook/weekly analysis/experiments/plan changes (`src/foundation/learning/*.ts`), Ledger/provider budget gate (`src/foundation/ledger/ledger.ts:1-13`, `provider/hub.ts:1-8`), Console UI/BFF (`src/foundation/console/*`, `src/components/console/*`, `src/app/console/**`, `src/app/api/console/**`), and U1 project/audit/session/secret foundation (`src/foundation/db/*`, `audit/*`, `auth/owner-session.ts`). The legacy single-owner stack (`src/db/schema.ts`, `src/foundation/{queue,mind,voice,shop,face}`) still serves `/`, `/queue`, `/weekly`, `/sales`, etc. and remains tested. New feature work should extend the newer units/console path unless it explicitly targets the legacy screens.
- **Risks / follow-up**:
  - Confirm and fix the middleware `PUBLIC_API` gap for `/api/webhooks/instagram`, `/api/webhooks/payment` and the three new `*/tick` routes (`src/middleware.ts:34-71`) — provider/scheduler POSTs without `Origin` would be rejected at the edge before reaching the route.
  - Preserve the two-generation boundary when changing schema/migrations: legacy 34-table schema and new 64-table unit schemas coexist; migrations 0000–0013 are applied by filename order and Drizzle snapshot metadata is incomplete after 0006.
  - Do not assume README covers U7–U9: rely on module headers, `docs/ops-runbook.md`, route files and this scan's artifacts for learning/console/operations.
  - `@noble/hashes` and several legacy env vars are unused; `scripts/quality-probe.mjs` can call a live model and reads `.env`.
  - Scan-only: no tests, build, lint or runtime checks were executed. Real `.env`/`.env.local` and AI-DLC tooling were not opened.
