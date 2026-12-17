# Code Summary — u2-runtime

**Stage:** code-generation · **Unit:** u2-runtime · **Date:** 2026-12-14 · **Version:** 1

Methodology: **test-after** (team contract), scope `mvp`, strategy `standard`. Each layer was implemented and then its tests were written and run before the next layer was trusted. Tests run against the real in-process Postgres (PGlite), including concurrent transactions; no repository call is mocked on the money path. No screens and no browser tests: this unit ships no screen.

---

## 1. What was built

### Data model and migration

| File | What it holds |
|---|---|
| `src/foundation/db/u2-schema.ts` | The fourteen records: `job`, `provider_config`, `quality_evaluation`, `cost_estimate`, `cap_state`, `reservation`, `settlement`, `ops_hold`, `overage`, `operation`, `money_exception`, `media_object`, `delivery_grant`, `over_cap_authorization`, plus their enums, checks and indexes. |
| `drizzle/0007_u2_runtime.sql` | Additive migration: the six enums, fourteen tables, checks, indexes, foreign keys, and the deferred `reservation_claim_complete_trigger` that refuses a committed half-written reservation claim. |
| `drizzle/meta/_journal.json` | Journal entry for `0007_u2_runtime` (no `0007_snapshot.json`; the migration is hand-written and its shape lives in `u2-schema.ts`). |

Indexes the plan names are present: `job(status, created_at)`, `operation(state, dispatched_at)`, `cap_state(scope, project_id, day)` (unique nulls-not-distinct), `media_object(project_id)`, plus the reservation/settlement/exception/hold/overage/authorization/delivery uniqueness guards.

### Ledger — the single money gate

`src/foundation/ledger/ledger.ts`:

- `reserve` — existing reservation answered first (open inside its window is returned without the refusal guards; settled/released returned closed); expired reservation renewal runs the guards then either extends the window or re-checks both caps, re-applies the **recorded** `reservedMinor`, clears `expiredAt`; new work claims `(project_id, operation_ref)` with `INSERT … ON CONFLICT DO NOTHING` before cap arithmetic; both cap rows upserted first; the parenthesised two-row conditional update is guarded by a savepoint; over-cap falls through to a single-use authorization bound to one project + `operationRef` + `capKind`, consuming it in the same transaction and auditing `OVER_CAP_AUTHORIZED`.
- `settleRecord` / `settle` / `settleForOperation` — lock the reservation `FOR UPDATE`; a persisted Settlement is returned unchanged; `lateSettlement` is `settledAt >= expiresAt`; a released reservation is corrected (`correctsRelease = true`); expiry return is undone only if the reservation still holds its own amount; overage writes `overage` and audits `OVERAGE` / `HARD_LIMIT_BREACH`; an open `MoneyException` is resolved and its `OpsHold` released in the same transaction.
- `release` — requires `pre_send_failure` or `provider_confirmation` proof; second release is a no-op; refuses a settled reservation.
- `expire` — locks each candidate, re-checks guards and open exceptions, returns the hold once to both drawn rows, sets `expiredAt`.
- `openException` — idempotent (one open exception per project/operation, one OpsHold); places/keeps the hold against both drawn cap rows; moves the operation to `exception`.
- `resolveException` — delegates to the same atomic settle path with the owner note; closes exception and releases hold with the Settlement.
- `acknowledgeOverage` — sets `acknowledgedAt` and audits `OVERAGE_ACKNOWLEDGED`.
- `setCap` / `setPortfolioCap` — audits `CAP_RAISED`; `readCaps`; `createLedger` facade.

### Provider hub

| File | Responsibility |
|---|---|
| `src/foundation/provider/capability.ts` | Capability timeouts, `MAX_ATTEMPTS = 2`, reservation window `T × (N + 1) + 5 min` (video 600 s → 2100 s), `reservationExpiresAt`. |
| `src/foundation/provider/types.ts` | Typed `ProviderError`, client interface, call request/context/result, hard limit; key never on the request. |
| `src/foundation/provider/selection.ts` | Configured-order walk; scores older than 30 days ignored; equal-or-higher best score only; equal top scores choose the cheapest that fits the ceiling; estimate over ceiling returns `QUALITY_BELOW_TARGET`; cold start follows order; downgrade needs override. |
| `src/foundation/provider/hub.ts` | `createProviderHub`: reserve → hard-limit capability check → operation row written before the network call → dispatch with retries and capability timeout → settle, or release/open exception; records provider, model, quality evidence, actual cost and usage; no silent fallback. |
| `src/foundation/provider/clients/http.ts` | Shared HTTP client: host allowlist, https, redirect host refusal, typed failures, 5 s/capability timeout, key only in `Authorization` header, raw body discarded. |
| `src/foundation/provider/clients/openai.ts`, `openrouter.ts`, `index.ts` | Typed clients per provider and config-entry dispatch. |

### Jobs

| File | Responsibility |
|---|---|
| `src/foundation/jobs/store.ts` | `enqueue`, `getJobStatus`, `listJobs`; validated kind/payload; project-scoped reads; malformed or other-project ids answer `null`. |
| `src/foundation/jobs/runner.ts` | `claimNext` with `FOR UPDATE SKIP LOCKED`, lease, expired-lease reclaim, `succeed` / `timeout` / `fail`, jittered retry, `runNext` with abort timeout. |

### Media

| File | Responsibility |
|---|---|
| `src/foundation/media/store.ts` | Project-scoped `putMedia`, `getMedia`, `deleteMedia`, `deliveryLink`, `readDelivery`; HMAC token (7 days, 5 downloads default); conditional download-count update so the last download is atomic; another project's media is `NotFound`; a grant for another project's media is refused before a token exists. |
| `src/foundation/media/storage.ts` | `MediaStorage` interface and in-memory adapter; production Supabase adapter is a loud TODO stub configured by `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_MEDIA_BUCKET`. |

### Reconciliation sweep (Step 11)

`src/foundation/reconcile/sweep.ts`:

- Eligibility uses one expression: `dispatched_at + (capabilityTimeout × (maxAttempts + 1) + 10 min) < now` for `dispatched` (and `exception`) operations, plus `released` operations whose `released_at` is inside the last 24 hours. The `CASE` is built from `CAPABILITY_TIMEOUT_SECONDS`, with the longest capability timeout as fallback when there is no estimate.
- Batches of 100 candidates by default (`limit` overridable), one transaction per batch, keyset cursor on `(dispatched_at, project_id, operation_ref)` so the table is never loaded whole.
- Each candidate's operation row is locked `FOR UPDATE SKIP LOCKED`; a locked or already-changed row is `skipped`.
- The provider usage record is read through the injected `usageReader` interface (`UsageReadResult`: `charged` | `no_charge` | `unreadable`). The default `recordedUsageReader` fails closed.
- Outcomes: charged → `settleForOperation` (a correction when released); provider-confirmed no charge → release with `provider_confirmation` proof for a dispatched operation, unchanged `stayed_released` for a released one, or a zero Settlement that closes an exception; unreadable / thrown / malformed answer → `openException` (never a zero).
- Every outcome is logged as `reconcile.operation` with project, operation, state, provider and outcome (NFR10.6).
- Exposes `sweepReconcile` / `runSweep`, and `createReconciler({ db, ... }).run(limit)` (logical-components `run(limit)`).

### Jobs route (Step 13)

`src/app/api/jobs/route.ts` — reuses `guard` / `refusalFor` from `src/app/api/projects/shared.ts`:

- `POST /api/jobs`: owner session + same-origin write guard; strict Zod body `{ projectId, kind, payload? }`; the project must belong to the signed-in owner (`projectRepo(ownerId).get`); enqueues and answers `201 { ok, job }`.
- `GET /api/jobs?projectId=…&jobId=…` (or `id=…`): owner session; owner-scoped project check; project-scoped status read; another project's job or missing id answers `404 NOT_FOUND`, malformed project scope `400 MISSING_PROJECT_SCOPE`.

### Ops cost lines and README (Step 14)

- `scripts/ops.mjs` (and its declaration `scripts/ops.d.mts`) — `statusReport` now also reads and renders the u2-runtime cost lines: every cap row (limit/spent/reserved), every open money exception as a `!! open money exception` line, and the last 20 provider calls with provider, model, state and actual cost (`unsettled` when no Settlement exists). The read-out stays SELECT-only and reads no secret.
- `README.md` — new section "The runtime: jobs, providers, money and media (u2)" including the ops cost lines and the unit's test commands.

---

## 2. What was reused

- **u1's owner session and route guard**: `guard` / `refusalFor` from `src/app/api/projects/shared.ts`, `ownerFromRequest`/`requireOwner` via that guard, `owner_session`, `sealCookieValue`, `SESSION_COOKIE`.
- **u1's project boundary**: `projectRepo(ownerId, { db }).get(projectId)` for owner-scoped project existence, `scope()`/`MissingProjectScope`/`ProjectNotFound` for tenancy.
- **u1's secret store**: `provider_key` read through `getSecret` in the hub; the key is revealed into a local variable for the call context only.
- **u1's audit**: `appendAudit` writing the immutable `audit_entry` (`OVERAGE`, `HARD_LIMIT_BREACH`, `OVER_CAP_AUTHORIZED`, `CAP_RAISED`, `OVERAGE_ACKNOWLEDGED`).
- **The shared database handle**: `src/db/client.ts` one handle for Postgres/PGlite; tests use `tests/setup.ts` and the u1/u2 fixtures.
- **The shared logger and redaction**: `src/shared/logger.ts` for `provider.call`, `provider.selection` and `reconcile.operation`.
- **The shared refusal shape**: `Failure` and `failureResponse`.

---

## 3. Deliberately left out

- **Screens, content, publishing, commerce and learning** (U3–U8) — this unit ships the money/media/job machine only.
- **Production Supabase media storage calls** — `createSupabaseMediaStorage` is a deliberate `TODO(u2-runtime)` stub that refuses loudly; every test injects `createMemoryMediaStorage()`.
- **A scheduler / tick registration for the reconciliation sweep** — the sweep is a callable module (`sweepReconcile` / `createReconciler().run()`); no cron/tick route calls it yet. The plan names the module, not a scheduler wiring.
- **A live provider usage reader** — the sweep takes the `usageReader` seam; the default reads only an already-recorded actual from the operation row and otherwise fails closed to a MoneyException. No live provider usage endpoint is called.
- **Media retention sweep** (mentioned in scalability-design) — no plan step defines it and it is not built.
- **Browser/E2E tests** — no screen exists in U2.

---

## 4. Deviations and noticed differences

1. **The migration is `drizzle/0007_u2_runtime.sql`, not `drizzle/0002_u2_runtime.sql`.** The plan names 0002, but `0002_owner_answer.sql` (and 0003–0006 from later units) already exist; 0007 is the next additive slot and is the one recorded in the journal. `drizzle/meta` has no `0007_snapshot.json`; the migration is hand-written and the schema types live in `src/foundation/db/u2-schema.ts`.
2. **Job attempt counting is 1-based and records the next attempt at failure time.** A queued job starts at attempt 1. `fail` moves a retryable job back to `queued` with `attempt = attempt + 1` (so a queued job waiting out its jitter delay already reads attempt 2/3), while `claimNext` increments the attempt only when reclaiming a `running` job whose lease expired. The table's `attempt between 1 and 3` check enforces the ceiling, so a fourth attempt cannot be written; the third failure closes the job `failed`. This is why `tests/jobs/retry.test.ts` asserts attempt 2 on the requeued row before attempt 2 starts.
3. **The reconciliation sweep also revisits `exception` operations past the revision window.** Step 11 names `dispatched` older than the window and `released` in the last 24 h. To make the planned behaviour "settling an operation with an open exception closes the exception and releases the OpsHold in the same transaction" reachable through the sweep (the named test), an operation in `exception` state is revisited on the same age rule: a later readable usage settles it through the Ledger's transaction and closes the exception/hold; an unreadable answer re-uses the existing exception. It is still never revisited inside its window.
4. **An operation without a reservation is skipped with a warning; an estimate-less operation uses the longest capability timeout.** The hub always reserves before writing an operation, so this is defensive. `usageReader` answers that are malformed or throw are treated as unreadable and open an exception rather than booking a zero.
5. **Ops read-out extension.** Step 14 names a README section for `ops` cost lines; the actual lines were added to `scripts/ops.mjs` (and `ops.d.mts`) so the README documents behaviour that exists, with a dedicated test `tests/ops/u2-status.test.ts`. This touches a file outside the plan's "Touches" list, in service of NFR10.4 ("an open exception is visible in `npm run ops -- status`").
6. **Extra test files beyond the plan's named list:** `tests/ledger/overage-ack.test.ts` (4 tests covering the overage acknowledgement refusals/audit), `tests/api/u2-jobs.test.ts` (route boundary), `tests/ops/u2-status.test.ts` (ops cost lines).
7. **Reconciliation and job runner are not wired to a route/worker cycle yet** (see "Deliberately left out"); they are modules with tests, callable from the future tick/worker layer.
8. **`MediaNotFound` is exported both as itself and as `NotFound`** for the media contract; tests use `MediaNotFound`.

---

## 5. Verification — the real numbers

Commands run after Steps 11–14:

| Command | Result |
|---|---|
| `npx vitest run tests/jobs tests/ledger tests/provider tests/media tests/reconcile tests/api/u2-jobs.test.ts tests/ops/u2-status.test.ts` | **26 files, 112 tests, all passed** (the unit's own command `tests/jobs tests/ledger tests/provider tests/media tests/reconcile` is 24 files / 105 tests; `tests/api/u2-jobs.test.ts` is 5; `tests/ops/u2-status.test.ts` is 2). |
| `npx vitest run tests/reconcile tests/api/u2-jobs.test.ts` | **2 files, 14 tests, all passed** (9 sweep + 5 route). |
| `npx vitest run tests/ops/status.test.ts tests/ops/u2-status.test.ts` | **2 files, 10 tests, all passed** (existing 8 + new 2). |
| `npm run typecheck` | clean, no output. |
| `npx eslint src/foundation/reconcile/sweep.ts src/app/api/jobs/route.ts tests/reconcile/sweep.test.ts tests/api/u2-jobs.test.ts tests/ops/u2-status.test.ts scripts/ops.mjs` | clean, no output. |

Per-file tests:

- Jobs: `tests/jobs/claim.test.ts` 5, `tests/jobs/retry.test.ts` 5, `tests/jobs/status.test.ts` 5 = 15.
- Ledger: `reserve` 8, `settle` 6, `expiry` 4, `concurrency` 3, `twin-last-room` 1, `correction` 2, `release` 5, `hold` 2, `overcap` 7, `window` 5, `identity` 2, `overage-ack` 4, `exception-race` 3, `sweep-vs-exception` 4 = 56.
- Provider: `selection` 6, `hub` 6, `ssrf` 3 = 15.
- Media: `isolation` 5, `delivery` 3, `delivery-concurrency` 2 = 10.
- Reconcile: `sweep` 9.
- API: `u2-jobs` 5.
- Ops: `u2-status` 2.

What the reconciliation tests prove:

- `tests/reconcile/sweep.test.ts` (9) — crashed process settled only strictly after the per-capability revision window (reasoning 960 s, video 2400 s); unreadable cost opens an exception with a 100 paise OpsHold and blocks a new reserve with `MONEY_EXCEPTION_OPEN`, and logs `reconcile.operation`; a wrong release is corrected by one Settlement with `correctsRelease`; a released operation older than 24 h is outside sweep eligibility; an open exception is settled and its hold released atomically (a temporary trigger on `settlement` makes the batch roll back and leaves exception/hold/caps untouched, then the retry succeeds); released + no charge stays released; dispatched + no charge releases with confirmation proof; batching one row per transaction (2 batches / 2 settled); default reader fails closed; malformed charge is unreadable; a reservation-less operation is skipped; video uses its own timeout.
- `tests/ledger/exception-race.test.ts` (3) — concurrent settlements return the same Settlement, close once and release once; an exception blocks its own project, not another when room remains; another project is refused only when the OpsHold leaves insufficient room, then allowed after resolution.
- `tests/ledger/sweep-vs-exception.test.ts` (4) — sweep-first and exception-first serialisation leave `reserved` non-negative and the portfolio hold standing; concurrent race passes; repeated/concurrent exception opening creates one exception and one OpsHold.
- `tests/api/u2-jobs.test.ts` (5) — no session refused on both verbs; enqueue + read status; unknown field / malformed payload / blank kind / cross-origin refused; another project's job `NOT_FOUND`; another owner's project `NOT_FOUND` on both verbs.

---

## 6. Tests written but not run

None in this unit. Every test above ran and passed. The full-suite coverage run (`npm run test:coverage`) and the production build are the checkpoint command, to be run after this unit's stages.

---

## 7. Not tested, and why

- **Live provider calls / live provider usage API**: no test makes a network call; provider clients are driven through injected stubs and `fetchImpl`, and the sweep takes a stub `usageReader`.
- **The Supabase media storage adapter**: it is a refusing TODO stub and is never called; the in-memory adapter covers the storage port.
- **A real scheduler running the sweep or jobs**: no scheduler exists in this unit; the modules are tested directly against the real database.
- **Screens/E2E**: none in U2.

---

## 8. Traceability

`traceability.json` in this directory: the covered acceptance criteria (AC5.1.1, AC5.1.2, AC5.1.3, AC5.1.5, AC5.1.6, AC10.1.5, AC11.1.1, AC11.1.3, AC11.1.4, AC15.1.1, AC15.1.2, AC15.1.3, AC15.1.4) and all fifteen business rules BR2.1–BR2.15, each pointing at the source file that implements it; this summary carries the tests that prove them.

## 9. Open items to report

- Wire `sweepReconcile` / `createReconciler().run()` into the daily tick (or an operator command) when the scheduler layer lands; until then reconciliation is callable, not scheduled.
- Replace the `createSupabaseMediaStorage` TODO stub with the private-bucket REST calls before production media is stored there.
- If a snapshot is wanted for `0007_u2_runtime`, regenerate one from `u2-schema.ts`; the journal and SQL are applied today.
