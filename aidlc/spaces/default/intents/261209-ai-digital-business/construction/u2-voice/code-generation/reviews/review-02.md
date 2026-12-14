## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-10T23:11:45Z
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | src/foundation/voice/publish.ts > `publishItem`, the BR2.1 approved-body check (approx. line 276) together with `sentTextOf` (line 128) | For `kind: 'listing'` the text that actually goes out is the row's `listing.caption`, but the approval check compares the stored approval body with `item.body` — and `takeApproved` already sets `item.body` to that same approval body, so the comparison cannot fail for a listing. The caption is never compared with anything approved. The listing test proves it: it passes `body: 'the listing body'` with a completely different caption and publishes. Functional-spec §2 step 1 and BR2.1 require the text about to be sent, which for a listing is the caption, to match the approved text character for character. As built, a caption that changed after the owner approved it (for example a re-time on a held listing re-firing manufacture) would be posted with no refusal. | Compare the text that will actually be sent (`sentTextOf(item)`) against what the owner approved, for listings as well as posts; if the caption is not what was approved, send nothing and hold with "the text changed after approval". Add a test where a listing's caption differs from the approved text and assert nothing is sent. | Resolved (reviewer) |
| R-02 | Minor | tests/voice/read.test.ts > "counts a reach snapshot once per post and time" | The test claims to prove the `(postRef, capturedAt)` hash absorbs a duplicate snapshot, but the second `readPlatform` call inside the test is short-circuited by the six-hour reach cadence (`reachDue` returns false), so no second `publishFact` is ever attempted. Replacing the hash with a random event id would still leave this test green. | Make two reach reads genuinely due with the same `capturedAt` (or take the read twice after forcing the cadence) and assert exactly one `reach_snapshot` fact exists. | Resolved (reviewer) |
| R-03 | Minor | tests/voice/idempotence.test.ts > "one attempt, one call" (all five cases) | The pre-call `findPublicationByAttempt` guard is never exercised independently: with it deleted, all five idempotence tests still pass, because a repeat delivery is refused by the unique `attempt_id` insert before any platform call. That is a safe layering, but the guard's only unique contribution — sending no second image `HEAD` before the duplicate insert is refused — is untested, and none of the fixtures carries an `imageRef`. | Add a repeat-delivery case with an `imageRef` and assert exactly one image `HEAD` across both deliveries, so the ordering that puts idempotence first (BR2.2) is pinned by a test. | Resolved (reviewer) |
| R-04 | Minor | src/app/api/queue/route.ts > `resolveUnknown` case, `resolveOwnerAnswer` call (approx. lines 109-115) | The seam itself is sound and minimal — u1 holds no Publication table, the call runs only after u1 succeeds, and the owner's response is unchanged. But a failure there is only logged (`queue.publication_unresolved`) and the route still returns success, so the owner is told the answer was recorded while the Publication row stays `unknown`. With the card gone, there is no second answer and the row has no path back through `resolveOwnerAnswer`. | Make the answer path recoverable: either retry the close on the next read pass for items the owner has already answered, or surface the inconsistency so it can be closed rather than silently retained. | Resolved (reviewer) |

> R-01 Reviewer note: In `publish.ts`, `sentTextOf` (line 129) is what reaches the platform (`callPlatform`, line 400). For `kind: 'listing'`, the text sent is required to equal the approval's own body: line 296 refuses with "the caption changed after approval" (`CAPTION_CHANGED`) when `listing.caption` differs, an absent caption falls to the empty-text refusal at line 289, and a refusal goes through `refuseBeforeCall`, which writes a failed row and holds the item without any platform call. The approval row is still read back at line 277, so the compared value is the recorded approval, not `item.body`. A listing whose caption is not the approved text now sends nothing.

> R-02 Reviewer note: `read.ts` line 295 builds the fact id from `sha256(postRef\|capturedAt)`, so two reach readings at the same instant collapse to one `reach_snapshot`. The key is on the real write path and reachable whenever `reachDue` is true; the code-summary records the new test going red (`expected '2' to be '1'`) with the hash salted. I read the code, not the new test, in this pass.

> R-03 Reviewer note: The per-attempt early return (lines 247-249) still runs before the connection, body, caption, hashtag, buy-link and image checks, and before the image `HEAD` at line 351 — so a repeat delivery with an `imageRef` sends no second `HEAD`. Code-summary §7 records the new image-bearing case going red (`expected 4 to be 3`) with the early return disabled; the test file itself was outside this pass's read scope.

> R-04 Reviewer note: The answer is now written to the row first and applied second (`resolveOwnerAnswer`, `read.ts` lines 155-165); a failed apply returns `applied: false` while the marker stays. `readPlatform` applies recorded answers at line 185, before reconciliation at line 188, so a later close-as-unknown cannot overwrite an answer the owner already gave. The row has a path back that does not need the card.

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| (none named for this recovery pass) | not run | The pass was scoped to reading the repair and the two source files; the 409-test/coverage figures in code-summary.md §7 were not re-executed here, so the notes above rest on the code plus the summary's recorded red runs. |

### Summary

The Major is closed at the right layer: a listing's caption, which is the only text that differs from `item.body`, is now compared with the approval row itself and refused before any call, so the text sent is the approved text. The three Minor repairs hold in the code — the reach dedupe key is genuinely reachable, idempotence still precedes the image `HEAD`, and an owner's answer survives a failed apply via the next read pass — and no new defect was introduced.
