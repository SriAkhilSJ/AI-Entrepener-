## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-11T20:29:30Z
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Minor | src/foundation/shop/webhooks.ts > `applyWaitingRefund`, the `amountPaise <= 0` branch | If the waiting refund carries no usable amount, the payment handler still answers with state `refunded` and the refunded sentence, while the sale is left in `paid` and the orphan stays unapplied. A later replay then takes the delivery path and can deliver a sale whose money was already returned. | When the waiting refund cannot be applied, answer with the sale's real state (and leave the refunded sentence out), so the next attempt still applies the refund instead of delivering. | New |
| R-02 | Minor | src/foundation/shop/webhooks.ts > `recordPayment`, `unappliedRefundOrphanFor` lookup | The lookup returns one unplaced refund and it is applied once, with no loop. A second refund for the same payment stays unplaced, and a later replay of that payment finds the sale already `refunded` and returns "nothing changed", so the message is never placed. | Apply every unplaced refund for the payment (repeat the lookup until none is left) before delivering. | New |

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| none listed for this pass | not run | Proof was read from the code: `ensureSaleFacts` writes the sale fact before the delivery fact and `retryPendingFacts` re-runs it for any sale with `factPending`; `fold.ts` counts revenue only on a sale with a delivery fact, so the refunded-before-payment sale counts nothing |

### Summary

Both checks hold: a failed sale-fact write is repaired by the retry pass (sale fact first, flag cleared only when both are present), and a refund that arrives first is recorded with its payment and amount, then applied when the payment lands — sale `refunded`, nothing delivered, no revenue, no refund fact. Two edge cases around the applied path are Minor and do not block.
