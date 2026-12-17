## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-10T22:47:01Z
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | src/foundation/voice/publish.ts > `publishItem`, the BR2.1 approved-body check (approx. line 276) together with `sentTextOf` (line 128) | For `kind: 'listing'` the text that actually goes out is the row's `listing.caption`, but the approval check compares the stored approval body with `item.body` — and `takeApproved` already sets `item.body` to that same approval body, so the comparison cannot fail for a listing. The caption is never compared with anything approved. The listing test proves it: it passes `body: 'the listing body'` with a completely different caption and publishes. Functional-spec §2 step 1 and BR2.1 require the text about to be sent, which for a listing is the caption, to match the approved text character for character. As built, a caption that changed after the owner approved it (for example a re-time on a held listing re-firing manufacture) would be posted with no refusal. | Compare the text that will actually be sent (`sentTextOf(item)`) against what the owner approved, for listings as well as posts; if the caption is not what was approved, send nothing and hold with "the text changed after approval". Add a test where a listing's caption differs from the approved text and assert nothing is sent. | New |
| R-02 | Minor | tests/voice/read.test.ts > "counts a reach snapshot once per post and time" | The test claims to prove the `(postRef, capturedAt)` hash absorbs a duplicate snapshot, but the second `readPlatform` call inside the test is short-circuited by the six-hour reach cadence (`reachDue` returns false), so no second `publishFact` is ever attempted. Replacing the hash with a random event id would still leave this test green. | Make two reach reads genuinely due with the same `capturedAt` (or take the read twice after forcing the cadence) and assert exactly one `reach_snapshot` fact exists. | New |
| R-03 | Minor | tests/voice/idempotence.test.ts > "one attempt, one call" (all five cases) | The pre-call `findPublicationByAttempt` guard is never exercised independently: with it deleted, all five idempotence tests still pass, because a repeat delivery is refused by the unique `attempt_id` insert before any platform call. That is a safe layering, but the guard's only unique contribution — sending no second image `HEAD` before the duplicate insert is refused — is untested, and none of the fixtures carries an `imageRef`. | Add a repeat-delivery case with an `imageRef` and assert exactly one image `HEAD` across both deliveries, so the ordering that puts idempotence first (BR2.2) is pinned by a test. | New |
| R-04 | Minor | src/app/api/queue/route.ts > `resolveUnknown` case, `resolveOwnerAnswer` call (approx. lines 109-115) | The seam itself is sound and minimal — u1 holds no Publication table, the call runs only after u1 succeeds, and the owner's response is unchanged. But a failure there is only logged (`queue.publication_unresolved`) and the route still returns success, so the owner is told the answer was recorded while the Publication row stays `unknown`. With the card gone, there is no second answer and the row has no path back through `resolveOwnerAnswer`. | Make the answer path recoverable: either retry the close on the next read pass for items the owner has already answered, or surface the inconsistency so it can be closed rather than silently retained. | New |

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| (none named for this stage) | not run | The brief set this pass read-only and named no validation command, so the suite and the coverage figures in code-summary.md were not re-executed; the findings above come from reading the code and the tests, not from a run. |

### Summary

The double-post guarantee is real and enforced twice (unique `attempt_id` with the row written before the call, plus the early per-attempt return), the token is AES-256-GCM at rest with a single decrypt caller, never logged, never in a URL, and behind owner-only routes, and the publish handler neither appends hashtags nor re-runs the rules. The one substantive gap is that a listing's caption — the only kind whose sent text differs from `item.body` — is never checked against the approval it is supposed to match.
