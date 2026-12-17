## Review

**Verdict:** NOT-READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-14
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Critical | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.6 | Settle is not idempotent, so a retried settle on the same `operationRef` adds the actual to spend twice and returns the reservation headroom twice; recorded spend stops matching actual spend. | Add a rule that settle and release are idempotent on `operationRef` and guarded by `Reservation.settledAt`. | New |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/entities.md > Reservation and CapState `day` | CapState project rows are keyed by `(projectId, day)` but a Reservation records no day, so an expiry or late settle crossing midnight cannot return money to the row it drew from — the old row keeps a phantom reservation or the new row's reserved goes negative. | Record the cap rows drawn from on the Reservation and state that expiry and settle adjust exactly those. | New |
| R-03 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/functional-spec.md > W2 step 8 and W4 | Release on "a failed call that never reached the provider" is undefined, and reconciliation only revisits `dispatched` rows, so a timeout release understates spend permanently and the settle-after-release case never fires. | Name which failures may release and have reconciliation also revisit recently released operations. | New |
| R-04 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.3 and BR2.5 | reserve returns an expired reservation unchanged while BR2.3 requires a live one, so a retry outliving its window is either refused forever or dispatched uncovered. | State whether an expired window yields a fresh reservation for the same `operationRef` or a named refusal. | New |
| R-05 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.11 | The single-use over-cap authorization is audited and named, but no record stores its `operationRef`, which cap it crosses, or whether it was consumed, so nothing enforces single use. | Add the authorization record with `consumedAt` and a rule binding consumption to the one over-cap reservation. | New |
| R-06 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.12 | With no QualityEvaluation rows there is no "highest score" and BR2.12 has no cold-start branch, and the `qualityTarget` passed in W2 step 1 is consumed by no rule. | Add the cold-start branch to BR2.12 and state what `qualityTarget` does, or remove it. | New |
| R-07 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/functional-spec.md > W6 step 3 | Creating a delivery link does not check the media belongs to the named project, so a grant can hand out another project's file. | Verify the media's project on link creation, as `get` does, and state it in BR2.14. | New |
| R-08 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/rules.md > BR2.8 | An open money exception blocks new reservations only for its own project, though the unknown amount still draws on the shared portfolio cap. | State how the portfolio cap covers an unresolved exception. | New |
| R-09 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/entities.md > DeliveryGrant | Nothing caps `downloads` at `maxDownloads` and the check-and-increment is not stated as atomic. | Add the constraint and an atomic conditional increment. | New |
| R-10 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u2-runtime/functional-design/entities.md > QualityEvaluation | `evaluatedAt` is recorded but no rule bounds score age, so a stale score decides provider choice indefinitely. | State a maximum score age and the fallback. | New |

### Summary

The money path drifts from reality in both directions: settle can book twice while a timeout release never books and is never revisited, and expiry or late settle cannot identify the daily cap row it must return to. The over-cap authorization, the cold-start quality branch and the delivery link's project check are asserted in prose but not modelled, so a developer would have to guess at three of the unit's most sensitive decisions.

Conversation language: English.
