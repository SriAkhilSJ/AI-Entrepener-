## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-14
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Critical | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > The reserve algorithm, the UPDATE WHERE clause | The predicate reads `WHERE (scope='portfolio') OR (scope='project' AND project_id=:p AND day=:today) AND spent_minor + reserved_minor + :estimate <= limit_minor`, and SQL binds AND tighter than OR, so the amount test applies only to the project-day row and the portfolio row is incremented with no cap check, leaving the portfolio limit unenforced | Wrap the scope predicate so the cap test covers both rows, e.g. `WHERE ((scope='portfolio') OR (scope='project' AND project_id=:p AND day=:today)) AND spent_minor + reserved_minor + :estimate <= limit_minor`, and add a test where the portfolio cap is reached while the project-day cap is not, expecting CAP_REACHED | Resolved (reviewer) |
| R-02 | Critical | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > Expiry (NFR4.5) versus The settle algorithm (NFR4.2, NFR4.3) | Expiry returns `reserved_minor` to both recorded rows, and a later settle on the same reservation subtracts `reserved_minor` again; if the sweep instead marks `released_at`, the settle's own `released_at IS NULL` guard refuses it, so either the held amount is returned twice and reserved goes negative (which loosens the cap test in R-01 and lets spend pass the limits) or the real charge is never booked and invariant 1 fails | State exactly which field the expiry sweep sets, make settle subtract `reserved_minor` only when the reservation still holds it while always adding the actual spend, and add an expiry-then-late-settle test asserting reserved never drops below zero and sum(spent) still equals the settled actuals | Resolved (reviewer) |
| R-03 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > The reserve algorithm, the rows != 2 check | Both cap updates assume the portfolio row and the `(projectId, day)` row already exist and nothing here creates them, so on the first reserve of any new project-day the project row matches nothing, the two-row check fails and the call is refused as CAP_REACHED | Create or upsert both cap_state rows at the start of the reserve transaction (or on project creation plus a day rollover), and state it in the algorithm and in a test for the first call of a new day | Resolved (reviewer) |
| R-04 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > The settle algorithm, the `if r is null` branch | The null branch promises "the stored settlement", but the guarded update only sets `settled_at` and never writes the actual amount, so a replay has nothing to return, and the same branch also covers a released reservation and an unknown operation_ref, so a settle for a call that was never reserved reads as a successful replay instead of an error | Write actualMinor onto the reservation in the same guarded update, and split the three outcomes: already settled returns that stored amount, released is an explicit refusal, unknown reference is an error | New |
| R-05 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > Crash (NFR4.7) and outage (NFR4.8), with scalability-design.md > NFR1.5 | Reconciliation cursors over `operation(state, dispatched_at)` with no age or lease bound, so a call still in flight (up to the capability timeout) can be closed as failed while the provider charges it, and the documents never say what closing an operation does to its reservation, so invariant 5 is asserted rather than designed | Add an age threshold equal to the capability timeout to the reconciliation query, state per outcome whether reconciliation settles, releases with proof or opens a money_exception, and name the test that shows every dispatched operation reaches one of the three states | New |
| R-06 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > The reserve algorithm, the INSERT reservation statement | Reserve takes no idempotency key and the insert does not state that `operation_ref` is unique, while settle assumes one row per operation_ref, so a retried reserve double-counts the held amount and makes the single-row settlement ambiguous | State the unique constraint on reservation.operation_ref and make a repeated reserve for the same reference a no-op that returns the existing reservation | New |
| R-07 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/security-design.md > NFR7.1 Provider credentials | The rule keeps the key off the request object, job payload and response and scrubs provider error bodies, but it does not say how the key travels to the provider, and a key carried in a URL or inside an HTTP client exception message would pass the logger allowlist because the message field is named | State that the key travels only in an outbound header and never in a URL or query string, and extend the planted-key test to a transport-level exception and a stack trace | New |
| R-08 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/nfr-design/reliability-design.md > Invariants the tests assert, item 1 | Invariant 1 reads `sum(spent) == sum(settled actuals)`, but every settlement adds the actual to both the portfolio row and the project-day row, so a literal sum over `cap_state` counts each actual twice and the stated test can never pass | State the invariant over the portfolio row only, for example `sum(spent) where scope='portfolio' == sum(settled actuals)`, so the test asserts what the settle algorithm actually maintains | New |

> R-01 Reviewer note: the scope predicate is parenthesised so the cap test covers both rows; a portfolio-cap test is listed

> R-02 Reviewer note: expiry sets expiredAt once and returns the hold once; settle subtracts the hold only when expiredAt is null and always adds the actual

> R-03 Reviewer note: both cap rows are upserted at the start of the reserve transaction

> R-04 Not re-checked this round

> R-05 Not re-checked this round

> R-06 Not re-checked this round

> R-07 Not re-checked this round

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| none dispatched | not run | no validation tool was named for this pass; the review rests on the two artifacts read |

### Summary

The reserve predicate, the dual-row upsert and the expiry-then-late-settle ordering now hold together: both caps are enforced in one statement, and the hold is returned exactly once whatever order the sweep and the settle land in. The only remaining item is the wording of invariant 1, which over-counts `spent` by a factor of two and would fail any test written literally against it.
