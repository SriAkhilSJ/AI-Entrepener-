# Business Rules — U4 Content

```yaml
rules:
  - id: BR4.1
    statement: Every content item is tied to a plan and an objective.
    category: validation
    applies_to: ContentPlan, ContentItem
    trigger: creating or editing a content plan or item
    logic: IF a ContentItem has no ContentPlan of the same project or no non-blank objective THEN refuse it; the plan objective, pillars and campaigns are structured, never prose blobs
    violation: an untied item is not produced, evaluated or submitted
    source: FR5.1

  - id: BR4.2
    statement: One idea yields the three formats, and a reel is rendered media, not a script.
    category: constraint
    applies_to: ContentItem, RenderJob
    trigger: creating a content item for a format
    logic: IF format is single_image THEN exactly one media entry; IF carousel THEN two or more ordered unique slides starting at order 0; IF reel THEN at least one rendered video media output from RenderJob; a script, text file or URL-only placeholder is never accepted as reel media
    violation: an item with wrong or missing rendered media is refused before evaluation and never shown for approval
    source: FR5.2

  - id: BR4.3
    statement: Local rendering is the guaranteed path; Canva is preferred only when entitled; Gemini Omni is optional only with budget approval.
    category: policy
    applies_to: RenderJob, ContentItem
    trigger: rendering an item for review
    logic: IF Canva OAuth, API entitlement and export testing pass THEN Canva may be attempted as the preferred renderer; IF Canva is disabled, unavailable or export fails THEN the renderer falls back to local rendering for the same item (availability fallback, not a cost downgrade); the local renderer produces real PNG for image/carousel and a Reel-compatible MP4 video (H.264/AVC avc1 in MP4, vertical frames) for reel, never an animated GIF labelled as a reel; IF Gemini Omni is chosen for video THEN only after owner budget approval and through ProviderHub/Ledger; the renderer actually used is recorded on RenderJob
    violation: an item without a successful render from an allowed renderer, or a reel without valid MP4/H.264 media metadata, is never submitted for approval
    source: FR5.3

  - id: BR4.4
    statement: Every item is evaluated for hook, relevance, brand, quality and CTA before the owner sees it.
    category: constraint
    applies_to: ContentEvaluation, ContentItem
    trigger: submitting an item to ReviewDesk
    logic: IF the item's current version/contentHash has no ContentEvaluation with all five criteria present and passed THEN refuse submission; IF any criterion fails the threshold THEN record failureReasons and keep the item out of review for redraft; IF the item is edited THEN a new evaluation is required for the new hash
    violation: an unevaluated or failed item never appears on Approvals
    source: FR5.4

  - id: BR4.5
    statement: Every affiliate post carries its own disclosure on line 1.
    category: validation
    applies_to: ContentItem, ReviewItem
    trigger: creating, editing, submitting or approving an affiliate item
    logic: IF ContentItem.isAffiliate is true THEN disclosure is non-blank and caption line 1 equals that disclosure (its own #ad disclosure); IF not affiliate THEN disclosure is null and no affiliate disclosure is fabricated
    violation: an affiliate item without its line-1 disclosure is refused before review and for approval
    source: FR5.5

  - id: BR4.6
    statement: One cross-project Approvals surface shows every needed detail before a decision.
    category: policy
    applies_to: ReviewItem
    trigger: listing the approval queue or opening an item
    logic: IF the owner opens Approvals THEN return only their own projects' Waiting items across projects with project, kind, age and preview; content/listing previews show caption, disclosure, price (when listing), what the buyer receives and the real /go or /buy link; plan/niche change previews show the proposal and its evidence; IF a required preview field is missing THEN refuse the item until complete
    violation: an item with an incomplete preview cannot be approved
    source: FR10.2

  - id: BR4.7
    statement: An approval binds to one item version and content hash.
    category: authorization
    applies_to: ReviewItem, Approval, Authorization
    trigger: approving an item or authorizing an external action
    logic: IF approve is called THEN lock lifecycle_state -> content_item (when referenced) -> review_item -> approval in that order, verify ContentItem current version/contentHash equals ReviewItem after locks, require itemId, version and contentHash to equal the current ReviewItem exactly; record an Approval Active for that exact tuple; only that version is approved; IF authorize or any consumer compares an old hash or version THEN refuse APPROVAL_STALE
    violation: no changed version or hash is ever approved or authorized by another version's approval
    source: FR10.6

  - id: BR4.8
    statement: Any edit invalidates the approval and returns the item to Waiting.
    category: constraint
    applies_to: ReviewItem, Approval, ContentItem
    trigger: editing caption, disclosure, price, link, listing or DM response
    logic: IF any of those fields changes THEN lock lifecycle_state -> content_item (kind content) -> review_item -> approval in that order, increment ReviewItem.version by one, recompute contentHash from the canonical payload, mark any Active Approval Invalidated (keeping it in history), clear rejection state and set state Waiting; the edited item cannot be approved or authorized under the old hash
    violation: an edited item never publishes on the old approval
    source: FR10.6

  - id: BR4.9
    statement: Rejection needs one line of reason and the next run redrafts from it.
    category: policy
    applies_to: ReviewItem
    trigger: rejecting an item
    logic: IF reject is called without a non-blank one-line reason THEN refuse; otherwise set state Rejected with rejectionReason stored; the next content run for that project reads the reason and redrafts a new version or item
    violation: no rejection without a reason, and a rejection is never silently dropped
    source: FR10.2

  - id: BR4.10
    statement: A DM response is approved and versioned as the whole response, not just its link.
    category: authorization
    applies_to: ReviewItem
    trigger: submitting, editing or approving a dm_reply item
    logic: IF kind is dm_reply THEN contentHash is sha256('dm:v1:' + JSON.stringify({to, text})) over the full response text and recipient; approval covers that exact version; any edit to the text or link invalidates it and returns the item to Waiting (BR4.8)
    violation: an unapproved or edited DM response is never authorized for reply
    source: FR10.6

  - id: BR4.11
    statement: A paused project holds its waiting and approved-but-unscheduled items; on resume they return to Waiting.
    category: policy
    applies_to: ReviewItem, Approval, Authorization
    trigger: project enters or leaves Paused, or an approval/authorization is requested while Paused
    logic: IF the project lifecycle is Paused THEN set held true for Waiting items and approved-but-unscheduled items, refuse new approvals and refuse publish/action authorizations with PROJECT_PAUSED, and no item is published; ON RESUME clear held, keep Waiting items Waiting and return approved-but-unscheduled items to Waiting with their Approval Invalidated
    violation: a paused project's items are never approved, authorized or published until resumed
    source: FR1.3

  - id: BR4.12
    statement: An authorization is single-use, expires in 15 minutes and is bound to the exact action tuple.
    category: authorization
    applies_to: Authorization, Approval, ReviewItem
    trigger: a unit requests permission for publish, sell, reply, refund, quality_override or over_cap
    logic: IF authorize is called THEN re-read the ReviewItem and require state Approved with matching version and contentHash; bind Authorization to (projectId, approvalId, contentHash, action, subjectId, version, amountMinor) with singleUse true and expiresAt 15 minutes; refuse APPROVAL_SCOPE_MISMATCH on project/action/subject/amount mismatch, APPROVAL_NOT_ACTIVE unless Approved, APPROVAL_STALE on hash/version mismatch; for refund require amountMinor and recompute the refund contentHash sha256('refund:<saleId>:<amountMinor>'); IF consume is called THEN in one transaction acquiring locks in the global order lifecycle_state -> content_item -> review_item -> approval -> authorization, revalidate the exact tuple, Approval still Active, ReviewItem still Approved at the same version/hash, project not Paused, consumedAt null and expiresAt in the future before setting consumedAt once; a previously issued authorization whose item was edited, approval invalidated or project paused is refused
    violation: no external action runs on an unbound, stale, reused, expired or mismatched authorization
    source: FR10.6

  - id: BR4.15
    statement: Every U4 decision transaction uses one global lock order.
    category: constraint
    applies_to: ContentItem, ReviewItem, Approval, Authorization
    trigger: approve, edit, reject, submit, authorize, consume, pause or resume
    logic: IF a transaction touches any of lifecycle_state (project), content_item, review_item, approval or authorization THEN acquire locks only in the order lifecycle_state (project row) -> content_item (ordered by contentItemId) -> review_item (ordered by itemId) -> approval (ordered by approvalId) -> authorization (ordered by authorizationId); approve, edit, reject and submit lock the applicable prefix through content_item before review_item and approval and verify the ContentItem current version/hash against ReviewItem after locks; authorize and consume lock the applicable prefix through content_item before review_item and approval, consume locks authorization last; never lock a later record before an earlier one; retries from a deadlock or serialization failure restart the whole transaction and repeat every check rather than reusing an earlier validation
    violation: no U4 transaction waits on a lock held by another in the opposite order; a retried consume never acts on a stale validation
    source: FR10.6

  - id: BR4.13
    statement: Plan and niche change approvals show the proposal and evidence, and U4 never applies the change.
    category: authorization
    applies_to: ReviewItem, Approval
    trigger: a plan_change or niche_change item is requested or approved
    logic: IF kind is plan_change or niche_change THEN preview includes the proposed change and its evidence (decision id, observed, expected or PlanChange fields); the owner's approval records the decision only; U4 returns the approval to the owning unit (U7/U1) to apply and U4 never writes a plan change or the project niche
    violation: U4 never changes a plan or niche itself
    source: FR10.2

  - id: BR4.14
    statement: Every U4 record is project-scoped, and U4 never performs a public action.
    category: authorization
    applies_to: ContentPlan, ContentItem, RenderJob, ContentEvaluation, ReviewItem, Approval, Authorization
    trigger: any read or write in U4
    logic: IF a record belongs to another project THEN answer NotFound; IF an action is publishing to Instagram, selling, charging, sending a DM or applying a change THEN it belongs to U5, U6 or U7 and U4 only supplies ContentItem, ReviewItem, Approval and Authorization; every approval is an owner decision, never system-generated
    violation: no cross-project read and no public action or sale from U4
    source: FR10.2
```

## Summary

| Rule | In one line | Source |
|---|---|---|
| BR4.1 | Every item tied to a plan and objective | FR5.1 |
| BR4.2 | Three formats; reel is rendered media, not a script | FR5.2 |
| BR4.3 | Local render guaranteed; Canva conditional; Gemini budget-approved | FR5.3 |
| BR4.4 | Evaluate hook, relevance, brand, quality, CTA before owner sees it | FR5.4 |
| BR4.5 | Affiliate disclosure on line 1 | FR5.5 |
| BR4.6 | One cross-project queue with complete preview | FR10.2 |
| BR4.7 | Approval binds one version and content hash | FR10.6 |
| BR4.8 | Any edit invalidates approval and returns to Waiting | FR10.6 |
| BR4.9 | Reject needs a reason; next run redrafts | FR10.2 |
| BR4.10 | DM response approved and versioned as a whole | FR10.6 |
| BR4.11 | Paused project holds items; resume returns to Waiting | FR1.3 |
| BR4.12 | Single-use 15-minute tuple-bound authorization | FR10.6 |
| BR4.13 | Plan/niche preview has evidence; U4 never applies it | FR10.2 |
| BR4.14 | Project-scoped records; U4 performs no public action | FR10.2 |
| BR4.15 | One global lock order for all decision transactions | FR10.6 |
