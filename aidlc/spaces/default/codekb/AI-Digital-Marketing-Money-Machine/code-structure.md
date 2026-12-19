# Code Structure — AI Founder

## Repository layout

```
.
├── src/
│   ├── app/                    Next.js App Router: 19 page/layout files, 78 route.ts files, client components
│   │   ├── api/                99 HTTP method handlers (legacy + new units)
│   │   ├── console/            U8 Console pages (portfolio, approvals, project, brain, studio, settings)
│   │   └── ...                 Legacy pages: /, /signin, /setup, /queue, /activity, /weekly, /sales,
│   │                           /settings, /connection, /buy/[token], /download/[token], /go/[token] route
│   ├── components/console/     U8 console UI: shell, primitives, screens, client islands
│   ├── db/                     Shared database client + legacy 34-table schema, indexes, seeds
│   ├── foundation/
│   │   ├── db/                 u1 unit DB re-export + tenancy scope() + u1/u2..u7 schema files
│   │   ├── audit/              u1 append-only audit writer, withAudit unit-of-work, audit page read
│   │   ├── auth/               Shared session/password/request helpers + legacy guard + u1 owner-session/profile
│   │   ├── session/            u1 owner session store
│   │   ├── secret/             u1 encrypted secret store + AES-256-GCM crypto-box
│   │   ├── project/            u1 project repo + closed lifecycle transition table
│   │   ├── connection/         u1 Instagram connection binding store
│   │   ├── recovery/           u1 snapshot export/import
│   │   ├── ledger/             u2 money gate, caps view
│   │   ├── jobs/               u2 job store + runner
│   │   ├── provider/           u2 provider hub, selection, HTTP clients, console operation ports
│   │   ├── media/              u2 media storage port (memory/Supabase) + media/delivery grants
│   │   ├── reconcile/          u2 reconciliation sweep
│   │   ├── brain/              u3 research desk, strategy maker, grounded ask, decision store
│   │   ├── content/            u4 content repo, renderer/render service, evaluator, reviewDesk, approvalGate
│   │   ├── instagram/          u5 publication, DM, comments, insights, webhook, connection, client
│   │   ├── commerce/           u6 offers, listings, checkout, webhooks, delivery, refunds, affiliate,
│   │   │                       commissions, content deals, privacy, retention, outbox, tick, read models
│   │   ├── learning/           u7 metrics vault, playbook, weekly analysis, experiment, plan change, tick
│   │   ├── console/            u8 console view builders, session, validation, errors, format, UI state
│   │   ├── operations/         u9 backup/restore crypto, exporter, storage, alerts, readiness, log, service
│   │   ├── clock/ chronicle/ facts/ queue/ rules/ workspace/   Legacy single-owner foundation core
│   │   ├── voice/ mind/ shop/ face/                             Legacy u2–u5 units (retired foundation)
│   ├── ui/                     Four presentational components + design tokens CSS
│   ├── shared/                 Result/Failure, error catalog, redacting logger, zod schemas, env, contracts/v1
│   └── middleware.ts           Edge origin check + cookie signature gate
├── tests/                      242 TS files (224 *.test.ts / *.spec.ts), by layer + e2e + fixtures
├── drizzle/                    15 SQL migrations 0000–0013 + meta journal/snapshots (to 0006)
├── scripts/                    ops*.mjs (U9), console-budget.mjs, console-timing.mjs, quality-probe.mjs
├── docs/ops-runbook.md         U9 operations runbook
├── demo/index.html             Static design demo (not built/linted)
├── .github/workflows/          ci.yml, ops-backup.yml, ops-drill.yml
├── package.json, package-lock.json, tsconfig.json, next.config.mjs, eslint.config.mjs
├── vitest.config.ts, playwright.config.ts, drizzle.config.ts
├── .env.example, README.md
└── fix-aidlc-console-flash.ps1 (AI-DLC/opencode tooling helper, not app code)
```

Observed scale (read from disk, not built): 318 `.ts`/`.tsx` files under `src/`
(~72,500 lines), 242 files under `tests/` (~59,700 lines), 170 files under
`src/foundation/`, 78 `route.ts` files / 99 method handlers, 19
`page.tsx`/`layout.tsx` files.

## File classification

Use the categories from `code-analysis-guide.md`:

### `src/shared` — Utility / Model / Configuration

| File | Category | Responsibility |
|---|---|---|
| `result.ts` | Model/Utility | `Failure {code, message, retryable}` and `Result<T>` ok/fail helpers |
| `errors.ts` | Model/Configuration | Closed `ERROR_CODES` + plain owner sentences |
| `logger.ts` | Utility | Single redacting structured logger (only allowed `console` user in `src/`) |
| `schemas.ts` | Model/Utility | Zod boundary schemas (drafts, queue actions, settings, auth, facts, etc.) |
| `env.ts` | Configuration | Required/optional env readers, model/payment config or null, live flags |
| `contracts/v1.ts` | Model/Utility | Canonical content hashing for C9/C10 (publish, DM, refund, review hashes) |

### `src/db` — Model / Configuration / Test

| File | Category | Responsibility |
|---|---|---|
| `schema.ts` | Model/Entity | Legacy/retired 34 tables + 27 enums, checks, indexes, relations |
| `client.ts` | Configuration/Repository | One process DB handle; `postgres` via `pg` or `pglite`; `setDb`, `openDb`, `withTransaction`, PGlite migration concatenation |
| `indexes.ts` | Configuration | Legacy index register asserted against `pg_indexes` |
| `seed.ts`, `seed-u1.ts`, `seed-console.ts` | Test/Fixture | Deterministic fixtures/reset, refuse `NODE_ENV=production` |

### `src/foundation/db` — Model / Configuration / Middleware(guard)

| File | Category | Responsibility |
|---|---|---|
| `client.ts` | Configuration/Repository | Re-exports shared handle; adds `transaction()` and `STATEMENT_TIMEOUT_MS = 5_000` |
| `tenancy.ts` | Middleware/Guard | Branded `ProjectId`; `scope(raw)` validates UUID and returns `{projectId, where(table)}`; `MissingProjectScope` |
| `env.ts` | Configuration | u1 required env check (`DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY_V1`, `APP_ORIGIN`) |
| `indexes.ts` | Configuration | u1 index register |
| `schema.ts` | Model/Entity | u1 7 tables (`project`, `project_setting`, `lifecycle_state`, `owner_session`, `secret`, `instagram_connection`, `audit_entry`) |
| `u2-schema.ts` | Model/Entity | u2 15 tables (jobs, provider config/evals/estimates, caps/reservations/settlements, exceptions/holds/overages, operations, over-cap authorizations, operation confirmations, media objects, delivery grants) |
| `u3-schema.ts` | Model/Entity | u3 7 tables (research reports, opportunities, affiliate candidates, sources, strategies, creative briefs, decision records) |
| `u4-schema.ts` | Model/Entity | u4 7 tables (content plans/items, render jobs, evaluations, review items, approvals, authorizations) |
| `u5-schema.ts` | Model/Entity | u5 6 `instagram_*` tables (publications, insight snapshots, comments, conversations, dm messages, webhook events) |
| `u6-schema.ts` | Model/Entity | u6 15 `commerce_*` tables (offers, listings, affiliate links, click-outs, buyers, checkouts, sales, deliveries, refunds, commission imports, content deals, retention policies, data requests, webhook events, fact outbox) |
| `u7-schema.ts` | Model/Entity | u7 7 `learning_*` tables (metric facts/daily, playbook entries/evidence, weekly analyses, plan changes, experiments) |

Totals across schema files: **98 `pgTable` declarations, 87 `pgEnum`
declarations**: the legacy 34-table schema and the newer 64-table project-scoped
schema coexist.

### `src/foundation/*` — Service / Repository / Utility / Configuration

| Folder | Generation | Category | Key files & patterns |
|---|---|---|---|
| `audit/` | u1 | Repository/Service/Utility | `writer.ts` (`appendAudit` insert-only), `unit-of-work.ts` (`withAudit` enforces exactly-one audit in transaction), `page.ts` keyset audit page |
| `auth/` | mixed | Service/Middleware/Utility | Legacy `guard.ts` (`OwnerSession` brand), `session.ts` (HMAC cookie + WebCrypto), `password.ts` (argon2id PHC), `rate-limit.ts` (Postgres bucket), `request.ts` (JSON/origin/response helpers); new `owner-session.ts` (u1 branded session), `owner-profile.ts` (read-only owner identity) |
| `session/` | u1 | Repository | `store.ts` — `owner_session` row issue/read/slide/revoke (30-day sliding) |
| `secret/` | u1 | Service/Utility | `crypto-box.ts` AES-256-GCM with key-version AAD; `store.ts` owner-scoped `get/put/remove/list`, no row read-back |
| `project/` | u1 | Repository/Service | `repo.ts` owner-bound project CRUD/settings/lifecycle + audit; `lifecycle.ts` closed transition table |
| `connection/` | u1 | Repository | Instagram account binding (`provider_account_id` unique) |
| `recovery/` | u1 | Service | `snapshot.ts` export/import with SHA-256 verify before transaction |
| `ledger/` | u2 | Service/Repository | `ledger.ts` reserve/settle/release/exception/overage/over-cap algorithms; `caps-view.ts` console read model |
| `jobs/` | u2 | Service/Repository | `store.ts` enqueue/status/list; `runner.ts` claim (`FOR UPDATE SKIP LOCKED`), lease/attempt/retry jitter |
| `provider/` | u2 | Service/Adapter/Configuration | `hub.ts` reserve→dispatch→settle; `selection.ts` quality-first; `clients/{http,openai,openrouter,index}.ts`; `operations.ts` console confirmation/overcap/provider switch |
| `media/` | u2 | Service/Adapter | `storage.ts` `MediaStorage` port (memory + Supabase REST adapter); `store.ts` project-scoped media + HMAC delivery grants (7 days/5 downloads) |
| `reconcile/` | u2 | Service | `sweep.ts` batch reconciliation of stale operations |
| `brain/` | u3 | Service/Repository/Utility | `researchDesk.ts`, `strategyMaker.ts`, `brainAsk.ts`, `grounding.ts`, `sourceGuard.ts`, `searchPlan.ts`, `brainRepo.ts`, `decisionStore.ts`, `metricsPort.ts`, `runtime.ts` |
| `content/` | u4 | Service/Repository/Adapter | `contentRepo.ts`, `renderer.ts` (PNG/MP4 via zlib + `h264-mp4-encoder`), `renderService.ts` (job orchestration, Canva/Gemini seams), `evaluator.ts` (ProviderHub reasoning scores), `reviewDesk.ts` (cross-project queue + decisions), `approvalGate.ts` (single-use 15-min tuple-bound auth), `runtime.ts` |
| `instagram/` | u5 | Service/Repository/Adapter | `publication.ts` (publish + reconciliation/ManualReview), `dm.ts` (24h window, approved replies), `comments.ts`, `insights.ts`, `webhook.ts` (raw HMAC), `connection.ts`, `client.ts` (C10 Graph client + reconciliation reads), `repo.ts`, `runtime.ts`, `tick.ts` |
| `commerce/` | u6 | Service/Repository/Adapter | `listing.ts`, `checkout.ts`, `webhook.ts`, `delivery.ts`, `refund.ts`, `affiliate.ts`, `commissionImport.ts`, `contentDeal.ts`, `privacy.ts`, `retention.ts`, `outbox.ts`, `readModels.ts`, `repo.ts`, `paymentClient.ts` (C11 Razorpay), `runtime.ts`, `tick.ts`, `config.ts`, `errors.ts`, `refundKey.ts` |
| `learning/` | u7 | Service/Repository/Utility | `metricsVault.ts` (C7 MetricsPort), `playbook.ts`, `weeklyAnalysis.ts`, `experiment.ts`, `planChange.ts`, `domain.ts` (pure helpers), `repo.ts`, `readModels.ts`, `runtime.ts`, `tick.ts`, `validation.ts`, `errors.ts` |
| `console/` | u8 | Controller-view/Utility | `portfolioView.ts`, `approvalsView.ts`, `projectView.ts`, `studioView.ts`, `brainView.ts`, `settingsView.ts`, `types.ts` (safe DTOs), `session.ts` (page owner gate), `validation.ts` (strict zod), `errors.ts` (closed mapping/log), `format.ts`, `safe-link.ts`, `sections.ts`, `ui-state.ts` |
| `operations/` | u9 | Service/Utility/Adapter | `crypto.ts` (AES-256-GCM envelope + manifest), `exporter.ts` (generic logical export/import/checksums), `storage.ts` (artifact adapters + retention math), `alerts.ts`, `audit.ts`, `checks.ts`, `readiness.ts`, `log.ts`, `service.ts`, `types.ts`, `time.ts`, `health-config.ts`, `errors.ts` |
| `workspace/`, `queue/`, `rules/`, `facts/`, `clock/`, `chronicle/` | legacy u1 | Service/Repository/Model | `workspace/settings.ts`; `queue/{states,transitions,decide,take,sweep,readiness,suggestion}.ts`; `rules/{rules,check}.ts`; `facts/{write,read,fold}.ts`; `clock/{registry,tick,pending}.ts`; `chronicle/append.ts` |
| `voice/`, `mind/`, `shop/`, `face/` | legacy u2–u5 | Service/Repository/Adapter | `voice/{connection,publish,read,store,registration,platform/*}.ts`; `mind/{run,drafts,angle,playbook,weekly,stopLoss,store,image,registration,model/*}.ts`; `shop/{manufacture,pdf,storage,delivery,checkout,links,webhooks,store,registration,provider/*}.ts`; `face/{dashboard,format,export}.ts` |

### `src/app` — Controller / View / Middleware

- **Server pages/layouts** (`page.tsx`, `layout.tsx`) are thin controllers: read
  session/cookies, redirect on failure, call a view/service read, render
  components.
- **Route handlers** (`route.ts`) are thin controllers: auth guard first
  (`guard()`/`consoleGuard`/`requireOwner`/tick-token/raw-body HMAC), same-origin
  on writes, strict zod parsing, call unit service, map known errors to closed
  codes/HTTP statuses, never expose stack or raw rows.
- **Client components** (`'use client'`) post JSON to route handlers and render
  server-provided view models (`queue-board`, `settings-form`, `run-now-button`,
  `pay-button`, `signin-form`, console `islands.tsx`/`shell.tsx`).
- **Shared API helpers**: `src/app/api/projects/shared.ts` (`guard`,
  `refusalFor`), `commerce/shared.ts`, `learning/shared.ts`, `console/shared.ts`
  (`consoleGuard`, `readStrictBody`, `ownedProject`, `consoleRefusal` with HTTP
  status map).
- **`src/middleware.ts`** — edge gate: same-origin on state-changing requests
  except `PUBLIC_API` (`/api/health`, `/api/ready`, `/api/tick`, `/api/auth`,
  `/api/webhook`, `/api/checkout`) and `/api/console/*`; cookie-signature check
  for `/api/projects*` and protected pages (`/queue`, `/activity`, `/settings`,
  `/setup`, `/weekly`, `/sales`, `/console`).

### `src/components/console`, `src/ui` — View / Static

- `components/console/shell.tsx` (client shell, project switcher, create-project
  dialog, focus-trapped drawer), `primitives.tsx` (Panel, KpiCard, StatusBadge,
  Banner, Skeleton, EmptyState, InlineChart, SafeAnchor, Money, Table),
  `screens.tsx` (Portfolio/Approvals/Project/Studio/Brain/Settings screens),
  `islands.tsx` (24 interactive client islands for console writes).
- `ui/{banner,button,empty,field}.tsx` + `tokens.css` (legacy design
  primitives); `app/console/console.css`.

### `scripts`, `drizzle`, `tests`, `demo` — Tooling / Migration / Test / Static

| Path | Category | Notes |
|---|---|---|
| `scripts/ops*.mjs` + `ops.d.mts`/`console-budget.d.mts`/`console-timing.d.mts` | Tooling | Plain Node 22 ESM ops runtime, backup/watch/drill/restore/monitor, console budget and timing gates |
| `scripts/quality-probe.mjs` | Tooling (one-off) | Reads `.env` and can call the live model; not in npm scripts |
| `drizzle/0000..0013*.sql`, `meta/_journal.json`, `meta/*_snapshot.json` | Migration | 15 SQL files; journal has 15 entries; snapshots stop at 0006 |
| `tests/**` | Test | Vitest suites by layer, `tests/setup.ts` PGlite harness, fixtures/stubs, Playwright e2e suites |
| `demo/index.html` | Static/Asset | Static design demo; ignored by eslint |

## Code patterns

1. **`Result<T, Failure>` at service boundaries** (legacy and shared helpers):
   explicit ok/fail without throwing; newer units often use typed Error classes
   with closed `code` enums (`CommerceError`, `ContentError`, `LearningError`,
   `MoneyError`, `ProviderError`, `InstagramError`, `OpsError`) mapped at the
   route layer via closed status tables.
2. **Branded authority types**: `OwnerSession` (legacy and u1),
   `ProjectId`/`ProjectScope` (`scope()`); type-level enforcement rather than
   reusable booleans.
3. **Thin controllers + shared guards**: auth/origin/body validation is first in
   every handler; helpers return a ready refusal `Response` or a guarded
   `{ db, owner }`; handlers never parse secrets or leak raw rows.
4. **Repository + project scope**: every newer repository starts queries from
   `scope(projectId)` or `requireOwnedProject(db, ownerId, raw)`; keyset
   pagination capped (commonly ≤ 50).
5. **Transactional audit invariant**: `withAudit` in u1; newer unit services
   call `appendAudit(tx, ...)` inside the same `transaction(...)` as domain
   writes (insert-only table with DB trigger).
6. **Fixed-order locking and state-conditional updates**: ReviewDesk locks
   `lifecycle_state → content_item → review_item → approval → authorization`;
   approval consume revalidates tuple; jobs use `FOR UPDATE SKIP LOCKED`; refunds
   claim `Dispatching` with a conditional single-row update; delivery counters
   conditional update with check constraint.
7. **Deterministic hashing/ids**: canonical JSON + SHA-256 helpers in
   `shared/contracts/v1.ts` for publish/DM/refund/review hashes; deterministic
   event/dedupe/fact ids; HMAC-signed tokens and raw-body signature verification
   on webhooks.
8. **Runtime dependency seams for tests**: each newer unit has `runtime.ts`
   (e.g. `brain/runtime.ts`, `content/runtime.ts`, `instagram/runtime.ts`,
   `commerce/runtime.ts`, `learning/runtime.ts`) resolving production deps
   (`createProviderHub`, real PaymentClient/MediaStore/MetricsPort, clock,
   logger) with injectable test stubs. Legacy units use `set*ForTest`/factory
   setters and `setDb`.
9. **Validation at every boundary**: zod schemas in routes and shared modules;
   parsers for webhook/provider payloads; model outputs parsed and unknown
   fields dropped.
10. **Safe read models for U8 Console**: view builders compose unit read models
    through `safeSection`/`dataOr`, return minimized DTOs with no secrets, tokens
    or buyer PII; client islands call BFF routes that reuse the same validation.
11. **Bounded tick workers**: explicit budgets/cutoffs (U5 10 jobs/15 s, U6 45 s
    dedicated / ≤10 s slice, U7 20 projects/45 s/10 s per project) and
    idempotency keys.
12. **No raw HTML sinks / no string SQL**: ESLint bans `react/no-danger`; SQL
    is Drizzle query-builder or sql template tagged expressions; `no-console`
    allows only the shared logger (and scripts).

No circular imports were observed in the main source reads; the shared
`src/db/client.ts` is intentionally imported by both legacy modules and new
units, and `src/foundation/auth/session.ts` cookie helpers are reused by u1
`owner-session.ts` to keep the same cookie name/attributes.
