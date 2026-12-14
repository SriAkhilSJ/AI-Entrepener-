# Code Quality Assessment — AI Founder

No build, test run or app start was performed for this assessment. Everything
below is read from source, configuration and the shipped SQL.

## Summary

| Dimension | Rating | Evidence |
|---|---|---|
| Naming clarity | Good | Domain words are used literally: `queue_item`, `decision`, `attempt`, `finding`, `publication`, `shop_orphan`, `paid_not_delivered`. No abbreviations in table or column names; every module header explains *why* it exists |
| Function size | Fair | Functions are single-purpose but long: `tick` (~150 lines), `manufacture` (~170), `publishItem` (~240), `handleRefundWebhook` (~110), `produceWeeklyAnalysis` (~140), `exportChunks` (872-line module of field maps). The "under 30 lines" ideal is not the project's convention |
| Error handling | Good with two exceptions | Every boundary returns `Result`; pause, rules and unknown publish outcomes fail closed; catches never swallow silently in the core. Exceptions: several owner decisions are multi-statement without a transaction, and `GET /api/settings` catches without logging |
| Test presence | Good | 71 vitest suites, ~2,443 `expect(` calls, 10 Playwright specs, an axe scan per screen, a planted-secret scan, a live-call refusal test |
| Duplication | Fair | The price ladder and the IST offset are duplicated; most other repetition is deliberate (plain sentences per module, test fixtures) |
| Dead code / unused surface | Fair | One unused table, one fact kind nothing writes, three dead config columns, two unused dependencies, unused env variables, a stale setup screen |
| Documentation | Good | README is a 426-line product + architecture guide; every module carries a "why" header; comments name the rule (`BR2.1`, `C11`, `M1`) they implement. No OpenAPI/Swagger, no ADR folder in-repo |
| Type safety | Good | `strict` + `noUncheckedIndexedAccess`; branded `OwnerSession`; zod at every boundary; only the DB handle needs a cast (`as unknown as Db` in three places) |

## Test coverage (read, not run)

- **Unit/integration**: `npm test` → `vitest run`, node environment, one fork,
  `tests/setup.ts` builds a real PGlite database from the shipped migrations and
  seeds deterministic fixtures before each test.
- **Coverage floor**: `npm run test:coverage` → thresholds lines 80, statements 80,
  functions 80, branches 75 (`vitest.config.ts`).
- **Coverage denominator**: `src/**/*.{ts,tsx}` **excluding** `src/app/**/page.tsx`,
  `src/app/**/layout.tsx`, all `src/app/**/*.tsx`, `src/middleware.ts`, `src/ui/**`
  and `src/db/seed.ts`. Route handlers, queue, rules, facts, clock, auth,
  workspace, voice, mind, shop and shared *are* measured. The exclusion is
  documented and the excluded surfaces are covered by the browser suite.
- **Suites by layer** (file counts): `tests/api` 15, `tests/mind` 12,
  `tests/shop` 12, `tests/voice` 7 + `tests/voice/platform` 3, `tests/queue` 5,
  `tests/face` 5, `tests/facts` 3, `tests/clock` 2, and one each for `auth`,
  `chronicle`, `db`, `rules`, `security`, `shared`, `workspace`.
- **Browser suite**: 10 specs — `screens`, `dashboard`, `dashboard-empty`,
  `buy`, `sales`, `weekly`, `paused`, `connection`, `disconnected`, `first-paint`.
  Two dev servers: seeded on 3100, empty install on 3101 with its own `distDir`.
  One worker because two browsers approving the same card would race.
- **Notable test designs**: `tests/queue/invariants.test.ts` and
  `transitions.test.ts` walk the table; `tests/shop/provider.test.ts` proves a live
  provider client cannot be built; `tests/voice/ssrf.test.ts` covers image/affiliate
  URL refusal; `tests/security/no-secrets.test.ts` plants a token in every place it
  could travel; `tests/db/schema.test.ts` asserts every registered index exists.
- **Gaps observed**: `npm run test:e2e` lists nine specs and omits
  `tests/e2e/first-paint.spec.ts`, so that spec only runs when Playwright is
  invoked directly. `tests/shared/units.test.ts` covers shared units; no suite
  asserts `/api/export`'s table list against the schema itself beyond its own
  held list (the README says the test now holds its own list — by design).

## Linting and formatting

- **ESLint 9 flat config** (`eslint.config.mjs`): `next/core-web-vitals` +
  `next/typescript`, plus `no-console` (allow `info`/`warn`/`error`, waived for the
  logger), `react/no-danger`, `react/no-danger-with-children`. Tests relax
  `no-explicit-any` and non-null assertions. The framework tree and `demo/` are
  ignored.
- **No formatter is configured** (no Prettier config, no format script). Formatting
  is consistent by hand.
- **Type check**: `tsc --noEmit` with the strict flags above, run first in CI.

## CI

`.github/workflows/ci.yml` — one job on push to `main` and on every pull request:
checkout → Node 22 + npm cache → `npm ci` → install Playwright chromium →
**refuse a live payment flag or any payment key** → `npm run test:shop:no-live` →
`npm run ci` (typecheck → lint → shop guard → coverage → build → e2e).
Concurrency cancels superseded runs; 30-minute timeout. There is no separate
staging deploy, no dependency audit step (`npm audit`), no CodeQL/Snyk, and no
branch protection visible in the repo.

## Documentation quality

- `README.md` is the product manual: nine screens, the connection's three words,
  the run / weekly / stop-loss rules, the shop's four ideas, the dashboard, the
  export, local setup, every command, the unit-scoped commands, and two "built
  beyond the approved design" sections listing deliberate deviations.
- Each module's header comment states the rule it implements and the constraint it
  keeps ("nothing here writes a u1 table", "the token never comes back out of this
  module", "no screen computes its own total"). That is why a newcomer can find
  the invariant that matters without reading the whole file.
- No `docs/` directory, no ADR folder, no OpenAPI document, no CONTRIBUTING. The
  API contract lives in route comments and this CodeKB.
- `AGENTS.md`, `aidlc/` and `.aidlc/` are AI-DLC tooling, not application docs.

## Technical debt signals

| # | Signal | Location | Impact |
|---|---|---|---|
| 1 | **No production account provisioning.** The only writer of `account` is `seed()`, which returns early when `NODE_ENV=production`; `OWNER_EMAIL` is in `.env.example` but never read | `src/db/seed.ts:109-125`, `src/db/client.ts:84`, `.env.example` | A production deploy has no way to create the one account. This is a release blocker, not a nicety |
| 2 | **Owner decisions are not transactional.** `approve`, `edit`, `reject`, `reapprove`, `resolveUnknown` write a `decision` then `UPDATE` the item in separate statements, although the module header says "the write is one transaction". Only `enqueue` uses `withTransaction` | `src/foundation/queue/decide.ts:169-405` | A crash between the two writes leaves a decision the item state does not reflect; the approval rule then reads a decision the row ignores |
| 3 | **`visit_fact` is never written in application code.** `publishVisitFact` is exported and tested but no route, handler or page calls it | `src/foundation/facts/write.ts:150` (only test callers) | The weekly funnel's `visits` gate always reads 0, so "visits per click" and "sales per visit" are degenerate in production |
| 4 | **`schedules` table is dead.** Declared, seeded, exported; no application code inserts or reads it. The clock uses `queue_item.scheduled_for` + `schedule_consumed` instead | `src/db/schema.ts:265`, `src/db/seed.ts`, `src/foundation/face/export.ts:386` | Dead schema, dead export surface; a future reader will assume schedules are rows |
| 5 | **The model block on Settings is display-only.** `workspace_settings.model_base_url`, `model_name`, `key_ref` are read and shown, never written by any route, and the model client reads only `MODEL_*` env | `src/db/schema.ts:148-150`, `src/app/settings/settings-form.tsx:88-90`, `src/foundation/mind/run.ts:143-145` | The owner sees a model configuration that does not drive the model |
| 6 | **`/setup` is stale.** Step 1 hard-codes "Status: NOT CONNECTED", a disabled Connect button and the sentence "Publishing arrives with the next unit" although `/connection` and u2 shipped | `src/app/setup/setup-steps.tsx` | A first-run screen that contradicts the app's real state |
| 7 | **Rate limiting is a read-then-write race** and keys on a client-supplied header | `src/foundation/auth/rate-limit.ts:34-61`, `src/foundation/auth/request.ts:82-89` | Concurrent attempts can exceed the cap; a forged `x-forwarded-for` changes the bucket when no trusted proxy strips it |
| 8 | **Duplicated constants.** The price ladder is declared twice with identical values; the IST offset is redeclared in at least five modules | `src/foundation/mind/drafts.ts:32`, `src/foundation/shop/manufacture.ts:35`; IST in `clock/tick.ts`, `mind/run.ts`, `mind/weekly.ts`, `mind/playbook.ts`, `queue/suggestion.ts`, `face/format.ts` | Silent drift: changing one ladder rung leaves the other behind |
| 9 | **Whole-table aggregates.** `moneySummary` and `usageSummary` select every fact row and fold in JS; `waitingCount` selects every waiting row to count it | `src/foundation/facts/fold.ts:129-139, 283-310, 142-149` | Fine for one owner's ledger, a scan-and-fold per dashboard render as data grows |
| 10 | **Silent catch on a settings read** | `src/app/api/settings/route.ts:45-50` | A database fault is reported to the owner but never logged |
| 11 | **`Intl` in one screen only** | `src/app/activity/page.tsx` (`toLocaleString('en-IN', …)`) vs the deliberate no-`Intl` rule in `face/format.ts` | Timestamp strings can differ between server, browser and CI for the same instant |
| 12 | **Unused dependencies and variables.** `@noble/hashes` is declared and never imported; `OWNER_EMAIL`, `INSTAGRAM_CLIENT_ID/SECRET/TOKEN_ENCRYPTION_KEY`, `PAYMENT_PROVIDER`, `PAYMENT_KEY`, `PAYMENT_WEBHOOK_SECRET`, `MODEL_BASE_URL`, `MODEL_NAME`, `MODEL_KEY` appear in `.env.example` and nowhere in code | `package.json`, `.env.example` | Install weight and a misleading configuration surface |
| 13 | **Global mutable test seams.** Seven `set*Factory` setters mutate module state; `readInFlight` is a module boolean | `mind/registration.ts`, `voice/publish.ts`, `shop/registration.ts`, `shop/checkout.ts`, `shop/webhooks.ts`, `voice/read.ts` | Safe because vitest runs a single fork and production has one instance; parallel workers or multiple instances would interfere |
| 14 | **One-off artefacts in the repo.** `scripts/quality-probe.mjs` reads `.env` and calls a live model provider (not wired to any npm script); `demo/index.html` is a 35 KB static design demo (not built, not linted) | `scripts/`, `demo/` | A stray run can spend money; the demo is documentation, not code |
| 15 | **A screen-load outbound call.** `/sales` runs `retryPendingFacts` and `reconcilePayments` (a Razorpay list call) on every render | `src/app/sales/page.tsx:62-70` | Page latency and provider rate budget coupled to how often the owner opens a screen |
| 16 | **`factsSince` truncates at 500 rows per kind** | `src/foundation/facts/read.ts:51-58` | A busy week silently reads a partial week; nothing reports the truncation |

No `TODO`, `FIXME`, `HACK` or `XXX` markers exist anywhere in `src/`, `tests/` or
`scripts/`. No `eslint-disable` comments were found. No hard-coded credentials were
found in source; the one planted password is the documented fixture
(`owner@example.com` / `correct-horse-battery` in `src/db/seed.ts`, refused in
production).

## Architectural gaps

- **No durable job queue.** `/api/tick` is the only driver; a missed tick is
  recovered by the heartbeat banner and the `missed_run` line, not by replay. A
  publish whose call never answered becomes `unknown` and waits for a human, which
  is the correct product decision but not a scalable one.
- **One tick does everything serially.** Expiry, missed, stranded, plan-change
  apply, the 50-minute run, pending drains, up to 10 publishes and the read pass
  all happen inside one request. A slow model run delays publishing for that tick.
- **In-process single-flight for reads.** `readInFlight` does not survive multiple
  instances; only the run lease is database-backed.
- **Ports are structural, not enforced.** `ReadinessPorts`, `ImageStore`,
  `ProductStore`, `PlatformClient`, `ModelClient`, `PaymentProvider` are TypeScript
  types; nothing stops a module importing another unit's table directly, and
  several modules do exactly that for reads (`mind/playbook.ts` reads
  `publications`; `queue/readiness.ts` reads `products` and `comments`).
- **A "one writer" rule enforced by comment.** The queue being the only writer of
  its state, and one screen never computing a total, are tested in places but not
  guarded mechanically.
- **Time zone hard-coded.** IST is five and a half hours in six modules, the week
  starts Monday, the run is 04:00, the rollover at 05:00. Multi-market means
  threading a locale, not a config change.

## What would block a much larger multi-project product

These are structural, not cosmetic. Each one is a schema or process change, not a
refactor:

1. **No tenant dimension anywhere.** `workspace_settings` is one row keyed
   `'primary'`; `stop_loss_state` and `run_lease` are one row each; `account`,
   `account_link`, `session` and `rate_limit` are global; every unique index
   (`weekStart`, `pattern + kind`, `platform + account_ref`, `providerPaymentId`)
   is global. There is no `project_id`/`org_id`, no row-level security, no scoping
   helper. Supporting N projects is a schema-wide migration plus a query-layer
   rewrite, and the single-row tables must first become per-project rows.
2. **One owner identity.** The branded `OwnerSession` is minted from a single
   `account` row; the login route looks up one email. There is no user table
   concept, no roles, no invitation, and no account creation path at all (finding
   #1). Multi-tenant needs identity, membership and authorisation, none of which
   exist.
3. **One Instagram account and one payment account.** `account_link` is unique on
   `platform + account_ref`; the connection screen owns "the" link. `Razorpay` keys
   are process-wide env. N projects means N credentials with per-tenant storage and
   per-tenant webhook routing — the webhook routes have no tenant resolution
   because `notes.productId` is the only routing key.
4. **Process-wide singletons.** The registry, the DB holder in `globalThis`, the
   model/voice/shop context factories, `readInFlight`, and the env-derived client
   config are all one-per-process. Horizontal scaling is possible for reads, but
   the run/read/publish cadence assumes "one process does the work".
5. **The clock is external and global.** A single `TICK_SECRET` proves the
   scheduler; there is no per-project schedule, no job isolation, no fairness, and
   one slow project's run blocks every other project's publish in that tick.
6. **Prompt and model configuration are env, not data.** `MODEL_ENDPOINT`,
   `MODEL_ID`, `SOURCE_ALLOWLIST` and the ₹500 lifetime cap are process constants.
   Per-project models, budgets and source allowlists have no storage.
7. **Business rules are global.** R1–R7 are one rule list for every account; the
   price ladder, the 3/5/1 draft limits, the 10-item queue ceiling, the 48-hour
   expiry, the five-download link and the four-week stop-loss are constants, not
   per-project policy.
8. **No API versioning or public contract.** Handlers are internal Next routes with
   `{ok, error}` bodies and no version prefix or OpenAPI document. An external
   product surface would need a versioned contract layer.
9. **Money and locale are single-market.** Integer paise, ₹ formatting with Indian
   grouping, `Asia/Kolkata` in the schedule default, and Razorpay as the only rail.
10. **Test seams are module globals.** Seven setter-based seams assume one process
    and one test worker; a larger suite would need real dependency injection to
    parallelise.
