# Code Generation Plan — u2-runtime

## Summary

- Builds: the job runner, the provider hub with quality-first selection, the Ledger (reserve, settle, release, expiry, over-cap), the **Settlement and OpsHold records** that make replay and portfolio protection explicit, the reconciliation sweep, project-scoped media storage and delivery links.
- Touches: `src/foundation/{jobs,ledger,provider,media,reconcile}`, `src/app/api/jobs`, `tests/{jobs,ledger,provider,media,reconcile}`, `drizzle/0002_u2_runtime.sql`.
- Tests: about 80 — the reserve/settle/expiry/release/correction algorithms, concurrent reserve idempotency, overage, money exceptions and the portfolio hold, provider selection and score staleness, job leasing and retries, media isolation and the atomic download limit.
- **No screens, no content, no publishing.** Those belong to U4–U8.

## Step 1 — Data model

- [x] `drizzle/0002_u2_runtime.sql` + schema: `job`, `provider_config`, `quality_evaluation`, `cost_estimate`, `cap_state`, `reservation`, `settlement`, `ops_hold`, `overage`, `operation`, `money_exception`, `media_object`, `delivery_grant`, `over_cap_authorization`
- [x] indexes: `job(status, createdAt)`, `operation(state, dispatchedAt)`, `cap_state(scope, projectId, day)`, `media_object(projectId)`

## Step 2 — Test runner

- [x] extend `tests/setup.ts` for the new tables; record the unit command `npx vitest run tests/jobs tests/ledger tests/provider tests/media tests/reconcile`

## Step 3 — Ledger

- [x] `src/foundation/ledger/ledger.ts` — `reserve` (guards, renewal branches, ON CONFLICT), `settleRecord` (writes the Settlement), `settle`, `release`, `readCaps`, `expire`, `resolveException` (settles and releases the OpsHold), `acknowledgeOverage` (sets `acknowledgedAt`), `setCap`, `authorizeOverCap`
- [x] the parenthesised two-row conditional update; the `FOR UPDATE` correction path; `expiredAt` handling; both cap rows upserted first; an open exception places an OpsHold against both caps

## Step 4 — Ledger tests

- [x] `tests/ledger/reserve.test.ts` — both rows or neither; portfolio-full-day-room -> CAP_REACHED; first reserve of a new day; a settled or released operationRef is returned closed and never re-reserved; **an existing open or closed reservation is returned unchanged while an exception or overage is open, and a renewal of an expired reservation is refused while an exception or overage is open**
- [x] `tests/ledger/settle.test.ts` — a persisted Settlement is returned on replay; never double-book; overage books actual and pauses; hard-limit audit; **lateSettlement is true when the settle transaction starts at or after expiresAt (swept or not) and false when strictly before, asserted both ways**; a new reserve is refused with OVERAGE_UNACKNOWLEDGED while an Overage row is unacknowledged, and acknowledgeOverage clears the refusal and audits OVERAGE_ACKNOWLEDGED
- [x] `tests/ledger/expiry.test.ts` — hold returned once, late settle adds only spend, reserved never negative
- [x] `tests/ledger/concurrency.test.ts` — 50 parallel reserves never exceed ₹10/day; two reserves on one operationRef create one row
- [x] `tests/ledger/twin-last-room.test.ts` — two simultaneous reserves on one operationRef when only one estimate of room remains: both callers get the SAME reservation, never `CAP_REACHED`, and reserved moves once
- [x] `tests/ledger/correction.test.ts` — a released operation later charged books once with `correctsRelease`, no double booking; **a charge confirmed more than 24 hours after release, outside sweep eligibility, still books one Settlement and spends once**
- [x] `tests/ledger/release.test.ts` — a release without proof (no pre-send failure, no provider confirmation) is refused; a second release is idempotent and changes nothing; a release whose usage later proves charged or unreadable becomes a correction or a money exception, never a zero
- [x] `tests/ledger/hold.test.ts` — an open exception holds the portfolio room; resolving settles and releases it; an exception opened on an expired-but-not-yet-swept reservation and resolved the next day leaves both original cap rows at their prior values and reserved never negative
- [x] `tests/ledger/overcap.test.ts` — single-use authorization bound to one project operation; consumed once; **the matrix: portfolio-only overage (day still fits, day reserve moves exactly once), daily-only overage, both caps exceeded (refused with one authorization), authorization amount exceeded (refused), wrong project or operationRef (refused), unauthorized cap bypass (the other cap is still enforced)**
- [x] `tests/ledger/window.test.ts` — the reservation window is capabilityTimeout x (maxAttempts + 1) + 5 min (BR2.10): video T=600s, N=2 gives 600 x 3 + 300 = 2100 s, asserted at both sides of that exact boundary; the expired-and-swept renewal re-checks both caps and re-applies the RECORDED reservedMinor even when the retry passes a different estimate (BR2.5)
- [x] `tests/ledger/identity.test.ts` — the same operationRef in two projects is two operations; a settle with the wrong project is refused

## Step 5 — Provider hub

- [x] `src/foundation/provider/selection.ts` — ordered walk, equal-or-higher score, cost tie-break, cold start
- [x] `src/foundation/provider/hub.ts` — reserve → hard limit → operation row → dispatch → settle/release
- [x] `src/foundation/provider/clients/*.ts` — one typed client per provider, host allowlist, capability timeout

## Step 6 — Provider tests

- [x] `tests/provider/selection.test.ts` — never a lower score; cold start follows order; override required; **a provider with an old high score (older than 30 days) loses to a lower-scored provider earlier in the configured order, proving the stale score is ignored rather than merely labelled**; **among providers with equal top scores the cheapest that fits the ceiling is chosen**; **when the best provider's estimate exceeds the ceiling the selection returns QUALITY_BELOW_TARGET and never silently picks a lower scorer**
- [x] `tests/provider/hub.test.ts` — no reservation, no call; every response records provider, model, quality evidence, actual cost and usage; typed failures; no silent downgrade; the key travels only in an Authorization header and never appears in a log
- [x] `tests/provider/ssrf.test.ts` — redirect to another host refused

## Step 7 — Jobs

- [ ] `src/foundation/jobs/runner.ts` — claim with `SKIP LOCKED`, lease, attempt, retry with jitter, timeout
- [ ] `src/foundation/jobs/store.ts` — enqueue, status, list

## Step 8 — Job tests

- [ ] `tests/jobs/claim.test.ts` — one worker per job; expired lease returns it
- [ ] `tests/jobs/status.test.ts` — status is readable within 60 s of enqueue (BR2.1)
- [ ] `tests/jobs/retry.test.ts` — three attempts max; no retry on a permanent error

## Step 9 — Media

- [ ] `src/foundation/media/store.ts` — put, get, delete, delivery link with HMAC and count
- [ ] `src/foundation/media/storage.ts` — the storage adapter behind an interface

## Step 10 — Media tests

- [ ] `tests/media/isolation.test.ts` — another project is `NotFound`; creating a DeliveryGrant for another project's media is refused before a token exists
- [ ] `tests/media/delivery.test.ts` — 7 days, 5 downloads, tampered token refused
- [ ] `tests/media/delivery-concurrency.test.ts` — two concurrent reads at the final download: exactly one receives the file, the count never exceeds max

## Step 11 — Reconciliation

- [ ] `src/foundation/reconcile/sweep.ts` — dispatched older than window, plus released in the last 24 h; settle, keep released, or open an exception

## Step 12 — Reconciliation tests

- [ ] `tests/reconcile/sweep.test.ts` — crashed process settled; unreadable cost opens an exception and blocks reserves; a wrong release is corrected; settling an operation with an open exception closes the exception and releases the OpsHold in the same transaction
- [ ] `tests/ledger/exception-race.test.ts` — two concurrent settlements of one operation where an exception is open: both return the same Settlement, the exception closes once, the hold releases once. Another project's reserve is refused ONLY when the OpsHold leaves insufficient portfolio room; if room remains it succeeds (an exception blocks new work for its own project, it is not a global freeze), and after resolution it succeeds
- [ ] `tests/ledger/sweep-vs-exception.test.ts` — the expiry sweep and an exception opening race on one reservation: whichever takes the row lock first, after both finish reserved is never negative and the portfolio hold stands until resolution; **repeated or concurrent exception opening for one operation creates one exception and one OpsHold**

## Step 13 — Routes

- [ ] `src/app/api/jobs/route.ts` — enqueue and read status, owner and project scoped

## Step 14 — Docs and traceability

- [ ] `code-summary.md`, `traceability.json`, README section for `ops` cost lines

## Deliberately left out

Content, publishing, commerce, learning and every screen. This unit ships the machine that spends money safely and stores files; nothing public.

## Definition of done

`npm run typecheck && npm run lint && npm run test:coverage && npm run build` green, with the coverage floor, and:
- the migration and its constraints match all fourteen entities;
- the money-path tests run against the real transactional database, including concurrent transactions, not mocked repository calls;
- the over-cap matrix and the exception/sweep races pass;
- provider keys never appear in logs, and provider, model, quality evidence and usage persist on every call;
- a delivery link refuses its sixth download and has no provider key in any log.

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "brownfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands.\n- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam."
    }
  ],
  "obligations": {
    "strategy": "standard",
    "strategy_volume": [
      "Five to eight tests per component.",
      "Unit tests plus integration tests for key boundaries.",
      "Add E2E, performance, or security tests when requirements demand them."
    ],
    "scope_floor": [
      "Meet an 80% line-coverage floor.",
      "Run the selected tests in CI before merge."
    ],
    "combination_rule": "Apply every selected-strategy obligation and every scope-floor obligation; neither replaces the other, and a targeted scope regression may add the narrowest necessary test type beyond the strategy default."
  },
  "plan_profile": {
    "methodology": "test-after",
    "runner_step": "Verify the existing test runner/configuration and record the exact unit-scoped command.",
    "runner_ready_before_first_test": true,
    "testable_layers": [
      "Data model / database behavior",
      "Repository / data access",
      "Business logic",
      "API / endpoint",
      "Frontend behavior"
    ],
    "steps": [
      "Project structure and production configuration skeleton.",
      "Verify the existing test runner/configuration and record the exact unit-scoped command.",
      "Data model / database behavior - implement.",
      "Data model / database behavior - write and run its tests after implementation.",
      "Repository / data access - implement.",
      "Repository / data access - write and run its tests after implementation.",
      "Business logic - implement.",
      "Business logic - write and run its tests after implementation.",
      "API / endpoint - implement.",
      "API / endpoint - write and run its tests after implementation.",
      "Frontend behavior - implement.",
      "Frontend behavior - write and run its tests after implementation.",
      "Environment/build configuration.",
      "Documentation and traceability."
    ]
  },
  "input_sha256": "sha256:c3562b9501a0ec83d0f01f726c8042b49ee27c47d4334c88fa02ea1be028b99d",
  "contract_sha256": "sha256:419b2b9517eb0590962e075ba7f5ff5dc70de099f4c34f5615d4724d84efb709"
}
```
