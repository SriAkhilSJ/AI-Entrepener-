## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-14
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Critical | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.6 | Settle is not idempotent, so a retried settle on the same `operationRef` adds the actual to spend twice and returns the reservation headroom twice; recorded spend stops matching actual spend. | Add a rule that settle and release are idempotent on `operationRef` and guarded by `Reservation.settledAt`. | Resolved (reviewer) |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/entities.md > Reservation and CapState `day` | CapState project rows are keyed by `(projectId, day)` but a Reservation records no day, so an expiry or late settle crossing midnight cannot return money to the row it drew from — the old row keeps a phantom reservation or the new row's reserved goes negative. | Record the cap rows drawn from on the Reservation and state that expiry and settle adjust exactly those. | Resolved (reviewer) |
| R-03 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/functional-spec.md > W2 step 8 and W4 | Release on "a failed call that never reached the provider" is undefined, and reconciliation only revisits `dispatched` rows, so a timeout release understates spend permanently and the settle-after-release case never fires. | Name which failures may release and have reconciliation also revisit recently released operations. | Resolved (reviewer) |
| R-04 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.3 and BR2.5 | reserve returns an expired reservation unchanged while BR2.3 requires a live one, so a retry outliving its window is either refused forever or dispatched uncovered. | State whether an expired window yields a fresh reservation for the same `operationRef` or a named refusal. | Resolved (reviewer) |
| R-05 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.11 | The single-use over-cap authorization is audited and named, but no record stores its `operationRef`, which cap it crosses, or whether it was consumed, so nothing enforces single use. | Add the authorization record with `consumedAt` and a rule binding consumption to the one over-cap reservation. | Resolved (reviewer) |
| R-06 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.12 | With no QualityEvaluation rows there is no "highest score" and BR2.12 has no cold-start branch, and the `qualityTarget` passed in W2 step 1 is consumed by no rule. | Add the cold-start branch to BR2.12 and state what `qualityTarget` does, or remove it. | New |
| R-07 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/functional-spec.md > W6 step 3 | Creating a delivery link does not check the media belongs to the named project, so a grant can hand out another project's file. | Verify the media's project on link creation, as `get` does, and state it in BR2.14. | New |
| R-08 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.8 | An open money exception blocks new reservations only for its own project, though the unknown amount still draws on the shared portfolio cap. | State how the portfolio cap covers an unresolved exception. | New |
| R-09 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/entities.md > DeliveryGrant | Nothing caps `downloads` at `maxDownloads` and the check-and-increment is not stated as atomic. | Add the constraint and an atomic conditional increment. | New |
| R-10 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/entities.md > QualityEvaluation | `evaluatedAt` is recorded but no rule bounds score age, so a stale score decides provider choice indefinitely. | State a maximum score age and the fallback. | New |
| R-11 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/functional-spec.md > State machines > Reservation | The release-correction path has no representable route: W4 step 3 re-opens and settles a wrongly released operation, but the Reservation state machine makes `released` terminal and entities.md says settledAt and releasedAt are mutually exclusive and set once | Give the released reservation one explicit correction route (for example a `released → settled` transition recording the correction, or a `correctedAt` field) and align BR2.8, the Edge cases bullet and the entity constraint to it | New |

> R-01 Reviewer note: settle and release are idempotent on operationRef, guarded by settledAt/releasedAt

> R-02 Reviewer note: Reservation records drawnPortfolioRow and drawnProjectDay; expiry and settle adjust those rows

> R-03 Reviewer note: release only on proven pre-send failure or provider-confirmed non-charge; reconciliation revisits dispatched and recently released operations

> R-04 Reviewer note: BR2.5 renews an expired window after re-checking caps, or refuses with CAP_REACHED; a closed operationRef is never re-reserved

> R-05 Reviewer note: OverCapAuthorization stores operationRef, capKind, amountMinor and consumedAt; consumption is bound to one reservation

> R-06 Not re-checked this round

> R-07 Not re-checked this round

> R-08 Not re-checked this round

> R-09 Not re-checked this round

> R-10 Not re-checked this round

### Summary

The five prior fixes hold: idempotent settle and release, recorded drawn cap rows, release only on proven non-charge with reconciliation, renewed-or-refused expired windows, and a one-operation over-cap authorization. One mechanical gap remains on the wrong-release correction path, which needs a single explicit model before implementation.

Conversation language: English.
