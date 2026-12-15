## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-15
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | src/foundation/instagram/client.ts > createInstagramClient publish and sendDm request bodies | publish sends `operation_ref: operationRef` in the provider request body (line 216) and sendDm sends `operation_ref: operationRef` (line 251). The local correlation id and operationRef must never be sent to the provider; the approved plan and client contract say the marker is local-only and reconciliation uses provider fields only. | Build provider request bodies from approved content fields only (caption, media, kind, firstComment, locationId for publish; recipient id and text for sendDm), never include operation_ref, operationMarker, or any local correlation metadata, and add a test asserting the request body has no such keys. | Resolved (reviewer) |
| R-02 | Major | src/foundation/instagram/client.ts > listRecentMedia and listRecentMessages complete semantics | `complete` is computed only as `next === null` (lines 287-288 and 327-328). If `paging.next` is present without `paging.cursors.after`, complete becomes true even though more pages exist. For messages, a single terminal page of 20 or fewer rows is reported complete even though Meta exposes only the 20 most recent messages, so the required visibility-limited complete=false behavior is not implemented. | Treat the presence of `paging.next` without a cursor as incomplete (complete false with no cursor is an error/unavailable condition), and mark message listings complete only when the requested window is fully observable within the 20-message visibility limit; add tests for paging.next without cursor and for a terminal 20-message page. | Resolved (reviewer) |
| R-03 | Major | src/foundation/instagram/publication.ts > reconcilePublication pagination loop; src/foundation/instagram/dm.ts > reconcileDmMessage pagination loop | Both loops throw RECONCILIATION_UNAVAILABLE as soon as a page reports `complete !== true` (publication lines 386-390, dm lines 421-425), before checking `nextCursor`. Any legitimate multi-page response with more cursor pages is therefore discarded as unavailable and cursor traversal is dead code. | Change the loop so a page with `complete === false` and a non-null nextCursor follows that cursor to the next page, and only fail as unavailable when a page is incomplete with no usable cursor, the visibility limit is exceeded, a provider error occurs, or the page cap is reached. | Resolved (reviewer) |
| R-04 | Major | src/foundation/instagram/publication.ts > executePublishJob success path unique platformPostId conflict | After a successful provider publish, `updatePublication` writes Published with platformPostId inside the try block (lines 687-702). A 23505 unique partial-index conflict on (project_id, platform_post_id) is caught by the generic catch at line 725 and misclassified as an uncertain outcome, moving the row to Reconciling and running reconciliation instead of explicitly refusing or resolving the duplicate provider post id claim. | Catch sqlErrorCode 23505 on the success update separately and transition to a clear owner-visible conflict outcome (ManualReview or Failed with an explicit duplicate-claim code) without running an automatic resend path, and add a test where the provider returns a post id already claimed by another publication. | Resolved (reviewer) |
| R-05 | Major | src/foundation/instagram/dm.ts > recordInboundDm | recordInboundDm updates or creates the conversation with state Open, lastInboundAt, and a new windowExpiresAt (lines 1281-1327) before inserting the inbound dm_message with onConflictDoNothing (lines 1328-1343). A replayed inbound message that conflicts on provider_message_id and returns null still extends the 24-hour window and reopens a closed or expired conversation. | Claim the inbound message insert first with onConflictDoNothing, or check whether it was inserted, and update the conversation window/reopen only when a new inbound message row is actually inserted; add a test that replaying an existing provider message id leaves the prior window and state unchanged. | Resolved (reviewer) |

> R-01 Reviewer note: client.ts publish and sendDm request bodies now carry only approved content fields (publish: kind, caption, media, optional firstComment/locationId; sendDm: recipient and message text) with no operation_ref or local correlation metadata; test asserts absence of keys and secret operationRef strings.

> R-02 Reviewer note: listRecentMedia returns complete=false and nextCursor=null when paging.next exists without cursors.after; listRecentMessages returns complete=false for a full 20-message page due to the visibility limit; tests cover both plus a 19-message complete page.

> R-03 Reviewer note: reconcilePublication and reconcileDmMessage follow nextCursor when a page is complete=false with a cursor, and fail as RECONCILIATION_UNAVAILABLE only on missing cursor, provider error, or the page cap; tests verify two-page traversal for both publication and DM.

> R-04 Reviewer note: executePublishJob catches sqlErrorCode 23505 on the Published update separately, transitions to ManualReview with RECONCILIATION_AMBIGUOUS, audits, and performs no resend or reconciliation call; test with an already-claimed platform post id passes.

> R-05 Reviewer note: recordInboundDm now claims the inbound dm_message insert with onConflictDoNothing before touching the conversation window; a conflicting replay returns message=null without extending or reopening the conversation, and the test confirms Closed state, lastInboundAt, and windowExpiresAt stay unchanged.

### Summary

All five prior Major findings are fixed and verified by the updated client, publication, and DM tests (3 files, 30 tests passing). No new blocking defects found; the unit is ready for implementation handoff.
