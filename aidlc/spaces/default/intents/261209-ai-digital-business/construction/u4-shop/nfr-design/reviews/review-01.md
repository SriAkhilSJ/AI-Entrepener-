## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-11T10:26:14Z
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/nfr-design/logical-components.md > `links` and the "How it plugs into u1, u2 and u3" table (C16) | `links` records "one click-out" per `/go/<token>` visit, which is a write on an unauthenticated public GET, and C16 writes a per-post visit fact. That contradicts security-design §1's "There is no other inbound write", and no abuse control (rate limit, dedupe, cap) is stated for an endpoint anyone on the internet can hammer to inflate a post's visit count. | State explicitly that `/go/<token>` writes a visit fact as a deliberate exception to "the webhook is the only door", and name what bounds that write (per-token and per-IP rate limit, or dedupe per token per short window). | New |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/nfr-design/performance-design.md > §4 "A crash cannot lose an order" | §4 promises "the sale, the delivery and the fact are written in one transaction", but the fact goes to u1 through C7 `publishSaleFact`, a different component's store. Nothing says that call joins u4's transaction. If the fact write fails after the sale commits, the sale exists but never appears on the Sales screen (which reads u1's folded facts) — a silent loss from the owner's point of view, which is the exact failure §4 says cannot happen. | Say whether C7 writes inside the same transaction and store as the sale, or define the reconciliation when the fact write fails (retry, or the attention list reading un-facted sales). | New |
| R-03 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/nfr-design/security-design.md > §1 "The webhook is the only door" | The response code for a duplicate `providerPaymentId` is not stated. Returning 4xx/5xx on a legitimate retry keeps the provider retrying forever; the design says only "a second delivery writes nothing". | State that a duplicate is acknowledged with the same 2xx as a first delivery. | New |
| R-04 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/nfr-design/security-design.md > §2 "The delivery token" — downloads | "Five, counted on each successful stream" is described as a read-then-write. Two simultaneous downloads of the same token can both pass a count of four. | Say the count is a single conditional update (increment where count < 5, refuse when no row is returned) so the cap holds under concurrency. | New |
| R-05 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/nfr-design/performance-design.md > §4 | §4 describes dying "after the sale but before the file is attached", but the file is built by `manufacture` at product time and the sale transaction already writes the delivery. The failure the paragraph illustrates is not one this flow can produce. | Restate the failure as one that exists here: a paid order for a product whose file/ref is absent, which then lands in `paid_not_delivered` and the C6b hold. | New |

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| n/a | Not run | The brief named no validation tools for this pass; the findings above are from reading the three artifacts. |

### Summary

The money path is sound: the webhook is signature-checked over the raw body in constant time, idempotent on the provider's id, and a crash before commit is covered by the provider's retry, so a paid order is not lost — the delivery token and file handling (128 bits, hashed, 72 h, five downloads, private bucket, streamed signed read, no storage URL exposed) and the storage-only redirect are safe and buildable. The two Majors are documentation-level contradictions a developer would otherwise resolve by guess: an unauthenticated click-out write that §1 says does not exist and does not bound, and a "one transaction" claim that spans u4 and u1's fact write.
