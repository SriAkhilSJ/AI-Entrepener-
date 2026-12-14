# Component Inventory — AI Founder

Each heading is a component whose name is used verbatim in
`reverse-engineering-timestamp.md` (`analyzed.components`). "Depends on" lists
internal modules and external services actually imported or called.

---

## shared

- **Path**: `src/shared/` — `result.ts`, `errors.ts`, `logger.ts`, `schemas.ts`, `env.ts`
- **Responsibility**: the vocabulary every other component answers in. `Result<T,
  Failure>` with `{code, message, retryable}`; the plain-sentence message
  catalogue; the single redacting logger; every zod boundary schema (drafts,
  queue actions, settings, auth, publish result, platform facts, money facts,
  usage, activity, product record, the C4 refusal); required-vs-optional
  environment reads with one sentence per missing variable.
- **Depends on**: `zod`, Node globals (`process`, `console` via the logger only).

## db

- **Path**: `src/db/` — `schema.ts`, `client.ts`, `indexes.ts`, `seed.ts`
- **Responsibility**: the single schema (34 tables, 24 enums, checks, unique and
  partial indexes, relations, inferred row types); the one engine switch
  (node-postgres in production, PGlite in tests/e2e) with `setDb` as the only
  testing seam and `withTransaction`; the readable index register asserted against
  `pg_indexes`; deterministic fixtures and `reset()` that refuse
  `NODE_ENV=production`.
- **Depends on**: `drizzle-orm` (`pg-core`, `node-postgres`, `pglite`), `pg`,
  `@electric-sql/pglite`, `node:fs`, `node:path`, `shared/*`, `foundation/auth/password`,
  `foundation/shop/pdf`.

## auth

- **Path**: `src/foundation/auth/` — `guard.ts`, `session.ts`, `password.ts`, `rate-limit.ts`, `request.ts`
- **Responsibility**: the owner boundary as a type (`OwnerSession` branded with a
  module-private symbol, minted only by `requireOwner`, re-checked by
  `assertOwner`); HMAC-signed cookie over a server-side session row; argon2id
  password hashing/verification with the cost travelling in the PHC string;
  Postgres-backed rate limiting; shared request helpers (JSON read, same-origin,
  session read, constant-time compare, JSON/failure responses, client address).
- **Depends on**: `@node-rs/argon2`, WebCrypto (`crypto.subtle`, `btoa`), `db`,
  `shared/*`.

## workspace

- **Path**: `src/foundation/workspace/settings.ts`
- **Responsibility**: the one workspace row — niche, model block, daily token cap
  (minimum 1000), pause and resume. `getSettings`/`setNiche`/`setDailyTokenCap`
  and `resume` require an `OwnerSession`; `pause` accepts `by: 'ai' | 'owner'` so
  the stop-loss can pause with nobody present; `pauseState` is the session-free
  read the tick and the banner use.
- **Depends on**: `db`, `shared/*`, `auth/guard`.

## queue

- **Path**: `src/foundation/queue/` — `states.ts`, `transitions.ts`, `decide.ts`, `take.ts`, `sweep.ts`, `readiness.ts`, `suggestion.ts`
- **Responsibility**: the queue state machine (11 states, 11 decisions, 16
  events) as a pure data table; the AI's `enqueue` (ceiling 10 under an advisory
  lock, duplicate-body refusal, C4 refusal shape) and the owner's `approve`,
  `edit`, `reject`, `reapprove`, `resolveUnknown`; the atomic consume
  (`takeApproved`), attempts, C2 result recording, the approval-standing rule; the
  maintenance sweeps (48 h expiry, 1 h missed, 15 min stranded, plan-change
  apply) and `hold`; per-kind readiness through ports; the suggested posting time.
- **Depends on**: `db`, `shared/*`, `auth/guard`, `rules/check`, `chronicle/append`,
  `workspace/settings` (pause read via the tick, not here).

## rules

- **Path**: `src/foundation/rules/` — `rules.ts`, `check.ts`
- **Responsibility**: R1 politics/religion, R2 guaranteed income, R3 financial
  advice, R4 a real person's private life, R5 unlawful, R6 every factual claim
  needs a covering source, R7 a source must be a publisher + link or a document id.
  One `check` function for three moments (`draft`, `product`, `publish`); a
  refusal writes a `finding` and an activity line and returns a `ruleRefusal`;
  an engine error counts as refused.
- **Depends on**: `db`, `shared/*`, `chronicle/append`.

## facts

- **Path**: `src/foundation/facts/` — `write.ts`, `read.ts`, `fold.ts`
- **Responsibility**: idempotent writers for comments, reach snapshots, money
  facts (sale/delivery/refund/click_out), visit facts and usage facts; `factsSince`
  on five tables using each table's own timestamp; `foldMoney` (M1–M5),
  `moneySummary`, `foldReach`, `reachSummary`, `usageSummary`, `tokensUsedOn`,
  `estimateCost`, `dateKeyInIst`, `LIFETIME_CAP_PAISE`, `waitingCount`.
- **Depends on**: `db`, `shared/*`.

## clock

- **Path**: `src/foundation/clock/` — `registry.ts`, `tick.ts`, `pending.ts`
- **Responsibility**: the job registry (`run`, `publish`, `manufacture`, `read`,
  `missed_run`) and ports (`due`, `state`, `readiness`, `record`, `rules`); the
  ordered tick (heartbeat → maintenance → missed-run → run at 04:00 → drain
  pending triggers → consume and publish → read); IST helpers; fail-closed pause
  reads; `triggerManufacture`, `startRun`, `maintenancePass`; pending manufacture
  triggers stored whole and drained after resume.
- **Depends on**: `db`, `shared/*`, `chronicle/append`, `rules/check`,
  `queue/{readiness,sweep,take}`, `workspace/settings`, `registry`.

## chronicle

- **Path**: `src/foundation/chronicle/append.ts`
- **Responsibility**: the append-only activity log (no update, no delete; a
  correction is a new entry naming the old one), the heartbeat write and the
  30-minute health read, activity reads with cursor windows, `hasActionSince`.
- **Depends on**: `db`, `shared/*`.

## voice

- **Path**: `src/foundation/voice/` — `connection.ts`, `publish.ts`, `read.ts`, `store.ts`, `platform/{client,credentials,shapes}.ts`, `registration.ts`
- **Responsibility**: the one Instagram connection with exactly three words and
  the token's encrypted life; the publish handler (idempotence first, connection,
  text equal to the approved text, hashtags already inside that text, buy link
  present, image reachable, one platform call, C2 report, one activity line); the
  read handler (reconcile pending publications, apply the owner's "did it post?"
  answer, comments on a 55-minute cursor, reach on 6-hour-then-daily cadence for
  at most 20 posts, one read in flight per process); the Graph client with the
  live-call refusal, header-only token and no redirects.
- **Depends on**: `db`, `shared/*`, `chronicle/append`, `facts/write`,
  `queue/take` (approved body, C2), `queue/sweep` (hold), `clock/registry`,
  `crypto` (AES-256-GCM).

## mind

- **Path**: `src/foundation/mind/` — `run.ts`, `drafts.ts`, `angle.ts`, `playbook.ts`, `weekly.ts`, `stopLoss.ts`, `store.ts`, `image.ts`, `model/*`, `registration.ts`
- **Responsibility**: one daily run inside a database lease (pause → budget →
  facts → one angle → one model call → parse → per-draft checks → queue → record);
  the draft rules (completeness, source fetch with DNS and redirect refusal, limits
  3/5/1, the code-owned price ladder); the code-drawn 1080×1350 JPEG and its
  store; the model client (45 s, JSON, live-host refusal); the playbook
  arithmetic; Monday's weekly read (funnel, exactly one weakest gate, at most one
  proposal, revert on a measured loss, measure the previous change); the
  four-week stop-loss that may pause but may never resume.
- **Depends on**: `db`, `shared/*`, `chronicle/append`, `facts/{read,fold}`,
  `queue/decide` (enqueue), `rules/check`, `workspace/settings` (pause, niche),
  `clock/registry`, `node:dns`, `node:crypto`, R2 or the local image store.

## shop

- **Path**: `src/foundation/shop/` — `manufacture.ts`, `pdf.ts`, `storage.ts`, `delivery.ts`, `checkout.ts`, `links.ts`, `webhooks.ts`, `store.ts`, `provider/{razorpay,signature}.ts`, `registration.ts`
- **Responsibility**: one approved listing → one PDF built in code → product
  guardrail → store → `stat` → product rows and the buy link; the four delivery
  checks and the delivery fact that makes a sale count; streaming the file through
  the app and counting on the first byte; checkout through the provider's payment
  link; the signed inbound webhooks (payment and refund) with the confirmed-payment
  rule, orphans and reconciliation; `/go` click-outs to stored targets only.
- **Depends on**: `db`, `shared/*`, `chronicle/append`, `facts/write`, `rules/check`,
  `queue/{sweep,take}` (hold, recordProduct), `clock/registry`, `node:crypto`,
  `node:fs`, `node:stream`, `zod`, Razorpay, R2 or the local product store.

## face

- **Path**: `src/foundation/face/` — `dashboard.ts`, `format.ts`, `export.ts`
- **Responsibility**: the dashboard's four parallel reads plus pause and freshness
  into one view model that computes no number; the single place a figure becomes
  words (₹ with Indian grouping, IST dates and times, plurals, deliberately no
  `Intl`); the export's per-table field allowlists, batched streaming generator,
  filename and exclusion note.
- **Depends on**: `db`, `shared/*`, `chronicle/append`, `facts/fold`,
  `workspace/settings`.

## app

- **Path**: `src/app/` — pages, client components, 15 route handlers, `layout.tsx`
- **Responsibility**: the server-rendered screens (`/`, `/queue`, `/weekly`,
  `/sales`, `/activity`, `/settings`, `/connection`, `/setup`, `/signin`,
  `/buy/[token]`, `/download/[token]`) and the HTTP surface listed in
  `api-documentation.md`; the shell's four banners (paused, needs
  re-authorisation, not connected, scheduler stale).
- **Depends on**: every foundation component, `db`, `shared`, `ui`, `next/*`,
  `react`.

## ui

- **Path**: `src/ui/` — `banner.tsx`, `button.tsx`, `empty.tsx`, `field.tsx`, `tokens.css`
- **Responsibility**: four presentational components and the design tokens. Banner
  is text plus one action (never colour alone); Button has `primary`, `outline`,
  `danger` and a 44 px minimum tap target; Empty and Field are the only other
  primitives.
- **Depends on**: `react` only.

## middleware

- **Path**: `src/middleware.ts`
- **Responsibility**: the edge front door — same-origin on state-changing
  requests (with `/api/health`, `/api/tick`, `/api/auth`, `/api/webhook*`,
  `/api/checkout` exempt) and a cookie-signature check that redirects to
  `/signin` for `/queue`, `/activity`, `/settings`, `/setup`, `/weekly`, `/sales`.
  It deliberately does no database work; the row and its expiry are verified in
  the route or page that reads them.
- **Depends on**: `next/server`, `auth/session` (WebCrypto only, edge-safe).
