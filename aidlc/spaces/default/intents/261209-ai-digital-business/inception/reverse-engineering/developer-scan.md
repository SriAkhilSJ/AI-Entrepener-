## Developer Code Scan Results

### Scan Coverage

- **Analyzed deeply** (read and understood, file by file):
  - `src/app/` — all 15 API route handlers, all eleven pages, the ten client
    components, `layout.tsx`, `blocks.tsx`, `nav.tsx`, `run-now-button.tsx`,
    `src/app/go/[token]/route.ts`
  - `src/db/` — `schema.ts` (all 34 tables, 24 enums, checks, unique and partial
    indexes), `client.ts`, `indexes.ts`, `seed.ts`
  - `src/foundation/auth/` — `guard.ts`, `session.ts`, `request.ts`, `password.ts`, `rate-limit.ts`
  - `src/foundation/workspace/settings.ts`
  - `src/foundation/queue/` — `states.ts`, `transitions.ts`, `decide.ts`, `take.ts`, `sweep.ts`, `readiness.ts`, `suggestion.ts`
  - `src/foundation/rules/` — `rules.ts`, `check.ts`
  - `src/foundation/facts/` — `write.ts`, `read.ts`, `fold.ts`
  - `src/foundation/clock/` — `registry.ts`, `tick.ts`, `pending.ts`
  - `src/foundation/chronicle/append.ts`
  - `src/foundation/voice/` — `connection.ts`, `publish.ts`, `read.ts`, `store.ts` (exports), `platform/client.ts`, `platform/credentials.ts`, `platform/shapes.ts` (via client), `registration.ts`
  - `src/foundation/mind/` — `run.ts`, `drafts.ts`, `angle.ts`, `playbook.ts`, `weekly.ts`, `stopLoss.ts`, `store.ts` (structure), `image.ts` (encoder head), `model/{client,prompt,shapes}.ts`, `registration.ts`
  - `src/foundation/shop/` — `manufacture.ts`, `delivery.ts`, `checkout.ts`, `webhooks.ts`, `links.ts`, `storage.ts`, `pdf.ts` (via callers), `store.ts` (exports), `provider/{razorpay,signature}.ts`, `registration.ts`
  - `src/foundation/face/` — `dashboard.ts`, `format.ts`, `export.ts`
  - `src/shared/` — `result.ts`, `errors.ts` (via callers), `logger.ts`, `schemas.ts`, `env.ts`
  - `src/ui/` — `banner.tsx`, `button.tsx`, `empty.tsx`, `field.tsx`, `tokens.css` (listed)
  - `src/middleware.ts`
  - `tests/` — `setup.ts`, the suite layout and representative suites
    (`security/no-secrets`, `shop/links` including the `/go` route, `db/schema`,
    `queue/invariants`), fixtures and stubs by name
  - `drizzle/*.sql` (list and purpose), `drizzle/meta/_journal.json`
  - Root config: `package.json`, `tsconfig.json`, `next.config.mjs`,
    `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`,
    `drizzle.config.ts`, `.env.example`, `.gitignore`, `README.md` (all 426 lines),
    `.github/workflows/ci.yml`, `scripts/quality-probe.mjs`
- **Skimmed only** (noted at module or directory granularity, not read line by line):
  - `src/foundation/shop/pdf.ts` — read through its callers (`renderPdf`,
    `pdfText`) and the storage verification path, not the PDF byte writer
  - `src/foundation/shop/store.ts` — export list and the queries used by
    delivery/webhooks/Sales, not every one of its 627 lines
  - `src/foundation/voice/platform/shapes.ts` — the schemas it exports as used by
    the client, not every shape
  - `src/foundation/mind/image.ts` beyond the header, fonts and encoder contract
  - `src/foundation/mind/store.ts` beyond its structure and the lease functions
  - `src/db/seed.ts` beyond the fixtures contract, the production refusal and the
    seeded ids
  - Client components' markup detail (`queue-board.tsx` beyond its states and
    actions, `settings-form.tsx`, `sales/needs-attention.tsx`, `weekly/*`)
  - `tests/**` — layout, config, helper roles and representative suites; the
    individual 71 suites were not read one by one
  - `drizzle/meta/*.json` snapshots (generated)
  - `src/ui/tokens.css` (design tokens)
- **Left out** (not opened; "What to Skip" in `code-analysis-guide.md` plus what
  the brief named):
  - `node_modules/`
  - `.next/`
  - `coverage/`
  - `test-results/`
  - `.git/`
  - `.env` (and any `.env.local`) — secrets are never read
  - `tsconfig.tsbuildinfo`, `next-env.d.ts`
  - `.aidlc/`, `aidlc/`, `.opencode/`, `.qodo/`, `.aidlc-scratch/` — AI-DLC and
    tooling, not application code
  - `.product-store/`, `.pglite-data/`, `.image-store/` if present — runtime data
  - `demo/index.html` — a static design demo, not built or linted (skimmed for
    purpose only)
  - `package-lock.json` — not parsed; declared ranges are recorded instead

### Packages Found

- `ai-founder` — single deployable — TypeScript/TSX — the one Next.js application
- No workspace, no monorepo, no second package: `package.json` declares no
  `workspaces`, and `src/` is the only application tree.

### Build System

- **Type**: npm + Next.js (`next build`), TypeScript compiler for checking only
  (`tsc --noEmit`), Drizzle Kit for migrations, Vitest for units, Playwright for
  e2e.
- **Config Files**: `package.json`, `package-lock.json`, `tsconfig.json`,
  `next.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`,
  `playwright.config.ts`, `drizzle.config.ts`, `.github/workflows/ci.yml`.
- **Build Dependencies**:
  - `next` → `react`, `react-dom`; the app imports `next/{headers,link,navigation,server}`
  - `drizzle-orm` → `pg` (production) or `@electric-sql/pglite` (tests/e2e)
  - `drizzle-kit` reads `src/db/schema.ts` → writes `drizzle/*.sql`
  - PGlite applies `drizzle/*.sql` by concatenation, in filename order
  - `@node-rs/argon2` and the two DB drivers are `serverExternalPackages` so
    neither is bundled
  - `scripts/quality-probe.mjs` is standalone and not part of any npm script

### APIs Discovered

- **HTTP route handlers (Next App Router) — 16 files, 21 method handlers**:
  - `POST /api/auth`
  - `POST /api/queue`
  - `GET`, `POST /api/settings`
  - `POST /api/run`
  - `POST /api/tick`
  - `GET`, `POST`, `DELETE /api/connection`
  - `POST /api/plan-change`
  - `POST /api/checkout`
  - `POST /api/deliver`
  - `GET /api/download/[token]`
  - `GET /api/export`
  - `GET /api/health`
  - `POST /api/webhook/payment`
  - `POST /api/webhook/refund`
  - `GET /go/[token]` (not under `/api`, still a route handler)
- **External contracts**: Instagram Graph (verify, container, publish, reply,
  comments, insights, image HEAD), an OpenAI-compatible chat-completions model
  provider, Razorpay (payment link creation, payment listing, signed webhooks),
  Cloudflare R2 (public images, private products).
- **Server actions**: none. Every mutation is a `fetch` to a route handler.
- **GraphQL/gRPC**: none.

### Frameworks & Libraries

- `next` `^15.5.7` — App Router, server components, route handlers, edge middleware
- `react` / `react-dom` `^19.2.0` — UI
- `drizzle-orm` `^0.44.7` / `drizzle-kit` `^0.31.6` — schema, queries, migrations
- `pg` `^8.16.3` — production Postgres pool
- `@electric-sql/pglite` `^0.3.13` — in-process Postgres for tests and e2e
- `zod` `^3.25.76` — every boundary payload and external answer
- `@node-rs/argon2` `^2.2.2` — argon2id password hashing
- `@noble/hashes` `^1.8.0` — declared, never imported (unused)
- `vitest` `^3.2.4` + `@vitest/coverage-v8` — unit and integration suite
- `@playwright/test` `^1.56.1` + `axe-core` `^4.11.0` — browser suite and a11y scans
- `eslint` `^9.39.1` + `eslint-config-next` `^15.5.7` — linting
- `typescript` `^5.9.3` — compile-time checking only

### Test Coverage

- **Test Directories**: `tests/{api,auth,chronicle,clock,db,face,facts,mind,queue,rules,security,shared,shop,voice,voice/platform,workspace}` (71 vitest suites) and `tests/e2e` (10 Playwright specs).
- **Test Frameworks**: Vitest (node environment, single fork, PGlite with the
  shipped migrations, deterministic seed before each test); Playwright chromium
  with two dev servers (seeded on 3100, empty install on 3101) and one axe scan
  per screen.
- **Coverage Config**: present — `vitest.config.ts` sets the v8 provider and
  thresholds lines 80 / statements 80 / functions 80 / branches 75, excluding
  pages, layouts, client components, `src/middleware.ts`, `src/ui/**` and
  `src/db/seed.ts`. Not run for this scan.
- **Scale observed**: ~2,443 `expect(` assertions across the suite; dedicated
  suites for the transition table, the approval rule, the money fold, the tick
  order, the publish path, the signed webhooks, the `/go` route and a planted
  secret scan.

### Code Quality Indicators

- **Linting**: ESLint 9 flat config at `eslint.config.mjs` — `next/core-web-vitals`
  + `next/typescript`, `no-console` restricted to the logger, `react/no-danger`
  and `react/no-danger-with-children` banned. No formatter configured.
- **CI/CD**: `.github/workflows/ci.yml` — one job (Node 22, Playwright chromium,
  an explicit refusal of `RAZORPAY_LIVE`/`RAZORPAY_*`, the shop's no-live guard,
  then `npm run ci` = typecheck → lint → guard → coverage → build → e2e). No
  dependency audit, no SAST, no deploy step.
- **Documentation**: `README.md` (426 lines) is a full product and architecture
  guide; every module carries a header comment naming the rule it implements and
  the invariant it keeps; `AGENTS.md` and `aidlc/` are AI-DLC tooling. No ADR
  folder, no `docs/`, no OpenAPI document.
- **Type safety**: `strict` + `noUncheckedIndexedAccess`; branded `OwnerSession`;
  zod at every boundary; three `as unknown as Db` casts around the engine switch.

### Technical Debt Signals

- No production path creates the owner account: `seed()` is the only writer of
  `account` and returns early when `NODE_ENV=production`; `OWNER_EMAIL` in
  `.env.example` is never read (`src/db/seed.ts`, `src/db/client.ts`).
- Queue decisions are not transactional: `writeDecision` then `UPDATE` in separate
  statements for `approve`/`edit`/`reject`/`reapprove`/`resolveUnknown`, although
  the module header claims one transaction (`src/foundation/queue/decide.ts`).
- `visit_fact` is written by nothing in application code; `publishVisitFact` has
  only test callers, so the weekly funnel's `visits` gate is always 0.
- `schedules` table is declared, seeded and exported but never written or read by
  the app; the clock uses `queue_item.scheduled_for`.
- `workspace_settings.model_base_url`, `model_name`, `key_ref` are displayed on
  `/settings` but never written by a route and never read by the model client.
- `/setup` step 1 still hard-codes "Status: NOT CONNECTED" with a disabled button
  and "Publishing arrives with the next unit".
- Rate limiting is a read-then-write over a Postgres bucket and keys on
  `x-forwarded-for`/`x-real-ip` without a trusted-proxy check.
- The price ladder is duplicated (`mind/drafts.ts` and `shop/manufacture.ts`); the
  IST offset is redeclared in five modules.
- `@noble/hashes` is declared and unused; nine `.env.example` variables are never
  read.
- `npm run test:e2e` omits `tests/e2e/first-paint.spec.ts`.
- `scripts/quality-probe.mjs` reads `.env` and calls a live model provider as a
  one-off; `demo/index.html` (35 KB) is a static design demo in the repo.
- `moneySummary`/`usageSummary` select whole fact tables and fold in JS;
  `factsSince` truncates at 500 rows per kind without reporting it.
- No `TODO`/`FIXME`/`HACK`/`XXX` markers and no `eslint-disable` comments exist in
  `src/`, `tests/` or `scripts/`.

## Handoff Summary

- **Intent-relevant finding**: This repository is already the application the
  intent describes — a working single-owner Instagram business operator — not a
  starting point. The approval boundary is the strongest part: `OwnerSession` is a
  branded type only `requireOwner` can mint (`src/foundation/auth/guard.ts:18-54`),
  every owner function requires it (`src/foundation/queue/decide.ts:150-405`), the
  publish path refuses text that differs from the approved decision
  (`src/foundation/voice/publish.ts:277-303`), and the AI can pause but literally
  cannot resume (`src/foundation/mind/stopLoss.ts` imports no `resume`). The
  business loop from the intent exists end to end: run → drafts → queue → approve
  → publish → sale → delivery → weekly read → stop-loss (`src/foundation/mind`,
  `voice`, `shop`, `face`). The single release-blocking gap is that a production
  install has **no way to create its owner account**: the only writer is
  `seed()`, which refuses `NODE_ENV=production` (`src/db/seed.ts:109-125`), and
  `OWNER_EMAIL` is never read.
- **Risks / follow-up**: (1) The account-provisioning gap above must be designed
  before any deployment; it is a security decision, not a script. (2) The
  non-transactional owner decisions can leave a `decision` row the item state does
  not reflect, which weakens the approval rule the product is built on. (3)
  `visit_fact` has no writer, so the funnel's two downstream gates are degenerate
  until u4 or the read pass writes visits. (4) Multi-project scale is a schema
  migration, not a feature: `workspace_settings`, `stop_loss_state`, `run_lease`,
  `account`, `account_link`, `session`, `rate_limit` and every unique index are
  single-tenant, and there is no tenant column or row-level security anywhere. (5)
  The test seams (seven `set*Factory` setters, `readInFlight`, the `globalThis` DB
  holder) assume one process and one test worker — the suite cannot be parallelised
  as written. (6) Nine of the `.env.example` variables are unused, so the
  configuration surface overstates what the app reads; `SESSION_SECRET`,
  `TICK_SECRET`, `APP_ORIGIN`, `DATABASE_URL` and (in production)
  `TOKEN_ENCRYPTION_KEY` are the real required set.
