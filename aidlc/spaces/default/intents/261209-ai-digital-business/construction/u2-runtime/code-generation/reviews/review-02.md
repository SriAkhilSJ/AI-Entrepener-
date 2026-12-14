## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-15
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Critical | src/foundation/provider/hub.ts > run > reservation check after reserve | The hub accepts any non-empty reservationId returned by reserve. For an operationRef that was already settled or released, reserve returns the old reservation, the hub rewrites the operation to dispatched, and it calls the provider again. A settled replay then returns the old Settlement without booking the new provider charge, while a released reservation lets a provider call proceed without a live cap hold. | Verify that the reservation is live and unsettled before dispatch, refuse or replay settled operations without a provider call, and never dispatch on a released reservation. Add a regression test for a repeated operationRef after settlement and after release. | Resolved (reviewer) |
| R-02 | Major | src/foundation/ledger/ledger.ts > reserve > existing reservation fast path | An existing live reservation is returned before requireNoProjectGuards runs. A retry on the same operationRef while the project has an open MoneyException or unacknowledged overage therefore still receives the reservation and can dispatch another provider call, leaving the first ambiguous charge unresolved. | Apply the exception and overage guards before an existing reservation can be reused for a new provider call, or make the hub refuse dispatch when the operation or project has an open exception. Cover the retry-while-exception-open path with a test. | Resolved (reviewer) |
| R-03 | Major | src/foundation/ledger/ledger.ts > release and runSettle > exception hold accounting | release does not check for an open money_exception. If release runs on a live reservation that has an open exception, release returns reserved_minor to the cap rows and sets released_at while the OpsHold remains unreleased; the later settle sees released_at, skips its own reservation decrement, then subtracts hold.held_minor again. This either fails the cap_state non-negative check and leaves the exception impossible to close, or subtracts another reservation's hold when other holds exist. | Refuse release while an open exception exists, or explicitly track that the hold was already returned so settle does not subtract it twice. Add a test that releases a reservation with an open exception and then resolves it. | Resolved (reviewer) |
| R-04 | Major | src/foundation/ledger/ledger.ts > resolveException and runSettle | resolveException locks money_exception before locking the reservation, while settle/runSettle locks the reservation and then locks money_exception FOR UPDATE. Concurrent owner resolution and hub or sweep settlement of the same open exception can deadlock, causing Postgres to abort one transaction with no retry path and potentially leaving a provider charge unbooked. | Acquire locks in one consistent order on every exception-resolution and settlement path, or serialize resolution on the reservation lock and handle deadlock retries explicitly. | Resolved (reviewer) |
| R-05 | Minor | tests/ledger/settle.test.ts > replay and late-settlement tests | The named tests cover settle replay, overage, and late settlement, but none exercises correction after release or resolveException/exception close, and the late-settlement test does not assert that reserved_minor returns to zero. The named tests also do not cover the sweep guards, hub reservation reuse, or credential handling claims. | Add focused tests for release correction, exception close including the release/exception interaction, reserved_minor after late settlement, sweep and exception serialization, hub refusal of settled or released reservations, and header-only non-logged credentials. | Resolved (reviewer) |
| R-06 | Minor | src/foundation/ledger/ledger.ts > release | The open-exception refusal runs before the already-released idempotency return, so a retried release on a reservation that was already released and later gained an open exception throws MONEY_EXCEPTION_OPEN instead of returning idempotently | Move the released_at idempotency check ahead of the open-exception check, or state that a release retry under an open exception is intentionally refused | New |

> R-01 Reviewer note: hub dispatches only on an open, in-window reservation; settled replays return the persisted settlement; released reservations are refused with RESERVATION_CLOSED

> R-02 Reviewer note: hub checks for an open money exception and an unacknowledged overage for the project before any provider call, after the existing-reservation return path

> R-03 Reviewer note: release refuses with MONEY_EXCEPTION_OPEN while an open exception holds the reservation for that project and operationRef

> R-04 Reviewer note: runSettle locks reservation then exception; resolveException locks the same two rows in the same order after its initial read; openException locks reservation first too

> R-05 Reviewer note: tests added for release correction, exception close, late settlement leaving reserved zero, release under exception, hub settled/released/exception/overage refusals, and key never logged

### Summary

All five prior findings are fixed in the code: the hub only dispatches on an open in-window reservation, the pre-dispatch exception and overage guards and the release guard are in place, and the lock order is consistent across settle, resolveException and openException. No Critical or Major defect remains in the reviewed files. The only new observation is a Minor ordering inconsistency in release idempotency when an exception is opened after release.
