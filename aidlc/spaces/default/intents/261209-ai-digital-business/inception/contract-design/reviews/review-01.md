## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-10T06:40:22Z
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md > C7 — u4 → MetricsVault: money facts > `eventId` origin | The `eventId` rule says it is "the provider's own event id for that event", but a `click_out` is produced by our own affiliate redirect: no provider emits an id for it, and C9 declares no affiliate-network integration. The store key for one of the four fact kinds is therefore undefined, so a retried click-out write has no dedupe rule and the click-out count the AI and the Sales screen read can be inflated. | Say where a `click_out` fact's `eventId` comes from — for example an id minted once per redirect and reused on a retry, or a stable hash as C16 does — and state that one fact per `eventId` applies to it. | New |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md > C9 — the outside world > Instagram row (`publishReply`), with C1 > `ApprovedItem` > `commentRef` and C3 > `comments[]` | A reply is drafted from a comment read through C3, whose `comments[]` carries only our `commentId`; C4 and C1 pass that along as `commentRef`; and `publishReply({commentId, body})` needs the provider's comment id. Nothing carries `platformCommentId` across this boundary and u2 has no read contract on the fact store, so the publisher cannot resolve the comment it must answer. The reading that works — `commentRef` is the provider's id — only holds if u3 is given that id, which C3 does not supply. | Pin one id: either add `platformCommentId` to C3's `comments[]` and to the `commentRef` C4 and C1 carry, or state that `commentRef` is the provider's comment id and that the draft is stamped with it when it is produced. | New |
| R-03 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md > C18 — pause and resume | `pause` declares `Failure{retryable:false}`. A pause is a write the AI makes on its own when the stop-loss fires; a transient store failure is declared final, so the AI can keep running and drafting after the owner has been told it stopped. `resume` being non-retryable is right — it needs the owner — but pause is not in that class. | Make `pause` retryable on a transient store failure, and keep `resume` non-retryable. | New |
| R-04 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/inception/domain-design/components.md > Part A — MetricsVault > ReachSnapshot attributes, read with contract-summary C21 | ReachSnapshot still carries a `visits` attribute, while C21 says visits are not written there and C16 gives visits their own fact with u4 as the only writer; C3's `reach[]` also leaves visits out. A reader who follows the entity definition can write visits from the reach read and count the funnel twice — the exact double count C21 was written to prevent. | Drop `visits` from ReachSnapshot, or state in C21 that the attribute stays unset on that write and is filled only by C16. | New |
| R-05 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md > C1 — u1 → u2: hand out work to publish > `buyUrl` row, with C10 > `startPublish` | C1 makes `buyUrl` required for a listing, yet the documented outcome when the product record has no buy link is C10 holding the item — a state C1 cannot return an item in, because it may not hand out a listing without that field. Nothing says what C1 does when a listing is due but the product record is not ready. | State the missing case: either C1 hands out the listing with `buyUrl` absent and C10 is the gate that holds it with the plain reason, or C1 itself declines to hand out a listing without a buy link. | New |
| R-06 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md > C6 — u1 → u4: manufacture an approved listing > Guarantee required | u4 is required to "verify the decision is approved for that item", but the payload carries only `decisionId` and no contract gives u4 a way to read a decision. u4 must either trust the caller — dropping the stated guarantee — or reach into u1 through a path no contract declares. | Pass the decision's action or approved state in C6's payload, or move that verification to C10 and say so. | New |

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| No stage validation tool is declared | Not run | Findings come from reading every contract against `unit-of-work.md`, `components.md`, `decisions.md` and `requirements.md`: unit direction, fact writers and keys, approval gating, and payload completeness. |

### Summary

The approval gate is now sound: C1's guarantee and C14's precondition state the same rule, an edit or rejection disqualifies an item, and only reschedule may follow an approval; C10 is the single owner of the publish-moment check, delivery is keyed as its own fact, and no contract calls a later unit. Two payload gaps remain worth fixing before Functional Design — a click-out has no defined store key, and the provider's comment id never crosses the boundary for a reply — alongside four clarifications that are cheap now and expensive after construction.
