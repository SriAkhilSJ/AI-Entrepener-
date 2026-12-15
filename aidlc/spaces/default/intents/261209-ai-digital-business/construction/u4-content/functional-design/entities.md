# Entities — U4 Content

The records U4 owns: content planning and production, render and evaluation evidence, and the versioned approval surface (ReviewDesk). Every record carries `projectId`.

Sources: `inception/units-generation/unit-of-work.md` (U4 Content), `inception/requirements-analysis/requirements.md` (FR5, FR7.2, FR10.2, FR10.6), `inception/domain-design/components.md` (ContentStudio, ReviewDesk), and contracts C6, C8, C9, C10 in `inception/contract-design/contract-summary.md`.

```yaml
entities:
  - name: ContentPlan
    description: The content plan for a project - pillars, calendar and campaigns tied to an objective.
    attributes:
      - {name: planId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: strategyId, type: identifier, required: true}
      - {name: objective, type: string, required: true}
      - {name: pillars, type: array, required: true, shape: "{name: string, description: string}"}
      - {name: calendar, type: array, required: true, shape: "{date: string, format: single_image|carousel|reel, campaignId?: string}"}
      - {name: campaigns, type: array, required: true, shape: "{campaignId: string, objective: string, startsAt?: string, endsAt?: string}"}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "objective is non-blank; a ContentItem without a plan or an objective is refused"
      - "every calendar entry names a date and a format; pillars and campaigns are lists, never prose blobs"

  - name: ContentItem
    description: One produced piece of content tied to an objective, with its public payload and current version.
    attributes:
      - {name: contentItemId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: planId, type: identifier, required: true}
      - {name: briefId, type: identifier, required: true}
      - {name: objective, type: string, required: true}
      - {name: format, type: enum, required: true, values: [single_image, carousel, reel]}
      - {name: caption, type: string, required: true}
      - {name: firstComment, type: string, required: false}
      - {name: locationId, type: string, required: false}
      - {name: isAffiliate, type: boolean, required: true}
      - {name: disclosure, type: string, required: false}
      - {name: media, type: array, required: true, shape: "{mediaId: string, order: integer, altText?: string}"}
      - {name: linkUrl, type: string, required: false}
      - {name: version, type: integer, required: true, min: 1}
      - {name: contentHash, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Draft, Evaluating, Ready, InReview, Approved, Rejected]}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "briefId references the U3 CreativeBrief; objective is non-blank and the planId belongs to the same project"
      - "single_image has exactly one media entry; carousel has two or more media entries with unique contiguous order starting at 0; reel has at least one rendered video media entry, never a script or URL-only placeholder"
      - "an affiliate item has a non-blank disclosure and caption line 1 equal to that disclosure (its own #ad disclosure); a non-affiliate item has disclosure null"
      - "every mediaId is a MediaObject key from U2 MediaStore for the same project; no media from another project"
      - "format maps explicitly to C10 PublishInput.kind: single_image -> image, carousel -> carousel, reel -> reel; never pass single_image to C10"
      - "contentHash is sha256('publish:v1:' + canonical JSON) over exactly the C10 PublishInput: kind (mapped), caption, media sorted by order with mediaId, order and altText only when present, firstComment only when present, locationId only when present; object keys sorted at every level and absent optional fields omitted; U5 must recompute identical bytes and hash from the same payload"
      - "any edit to a public field recomputes contentHash and increments version"
      - "version increments by one on every edit; contentHash changes whenever the public payload changes"

  - name: RenderJob
    description: One render attempt for a ContentItem through the preferred renderer with local fallback.
    attributes:
      - {name: renderId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: contentItemId, type: identifier, required: true}
      - {name: format, type: enum, required: true, values: [single_image, carousel, reel]}
      - {name: renderer, type: enum, required: true, values: [local, canva, gemini_omni]}
      - {name: status, type: enum, required: true, values: [Queued, Running, Succeeded, Failed]}
      - {name: outputMediaIds, type: array, required: true}
      - {name: failureReason, type: string, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: finishedAt, type: timestamp, required: false}
    constraints:
      - "local rendering is always available and is the guaranteed production path; Canva is attempted only when OAuth, API entitlement and export testing pass; Gemini Omni is used only with owner budget approval through ProviderHub/Ledger"
      - "the local renderer produces PNG media (contentType image/png) for image and carousel slides, and a real Reel-compatible MP4 video (contentType video/mp4, H.264/AVC avc1 video stream, vertical 9:16 frames) for reel; an animated GIF is never labelled or stored as a Reel"
      - "when Canva is disabled, unavailable or its export fails, the attempt falls back to local rendering for the same item; this is an availability fallback, never a quality downgrade to save money"
      - "Succeeded requires at least one outputMediaId for the format (reel one video media with MP4/H.264 metadata, carousel ordered PNG slide medias, image one PNG); Failed carries a non-blank failureReason and no outputMediaIds"
      - "the renderer actually used is recorded; a render failure leaves the item out of review"

  - name: ContentEvaluation
    description: The pre-approval quality evaluation of a ContentItem.
    attributes:
      - {name: evaluationId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: contentItemId, type: identifier, required: true}
      - {name: version, type: integer, required: true, min: 1}
      - {name: contentHash, type: string, required: true}
      - {name: hook, type: number, required: true, min: 0, max: 1}
      - {name: relevance, type: number, required: true, min: 0, max: 1}
      - {name: brand, type: number, required: true, min: 0, max: 1}
      - {name: quality, type: number, required: true, min: 0, max: 1}
      - {name: cta, type: number, required: true, min: 0, max: 1}
      - {name: passed, type: boolean, required: true}
      - {name: failureReasons, type: array, required: true}
      - {name: rubricVersion, type: string, required: true}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "all five criteria hook, relevance, brand, quality and CTA are evaluated before the owner sees the item; a missing criterion is refused"
      - "passed is true only when every criterion meets the rubric threshold; failed reasons are recorded and the item is not submitted to ReviewDesk"
      - "evaluation is tied to the exact content version and contentHash; an edit requires a new evaluation before review"

  - name: ReviewItem
    description: One versioned approval item on the single cross-project queue.
    attributes:
      - {name: itemId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: enum, required: true, values: [content, listing, dm_reply, plan_change, niche_change, quality_override, refund]}
      - {name: subjectId, type: identifier, required: true}
      - {name: contentHash, type: string, required: true}
      - {name: version, type: integer, required: true, min: 1}
      - {name: state, type: enum, required: true, values: [Waiting, Approved, Rejected, Superseded]}
      - {name: preview, type: map, required: true}
      - {name: rejectionReason, type: string, required: false}
      - {name: held, type: boolean, required: true}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "kind content hashes publish:v1 canonical PublishInput (C10); kind dm_reply hashes sha256('dm:v1:' + JSON.stringify({to, text})) (C10); kind refund hashes sha256('refund:<saleId>:<amountMinor>'); other kinds hash their canonical public payload; the hash is recomputed on every edit"
      - "preview for content/listing shows caption, disclosure, price (when listing), real /go or /buy link; plan_change or niche_change shows the proposal and its evidence; missing required preview fields are refused"
      - "version starts at 1 and increments by one on every edit of caption, disclosure, price, link, listing or DM response; edit sets state Waiting and invalidates any active Approval"
      - "state Approved requires an active Approval with matching itemId, version and contentHash; Rejected requires a non-blank one-line rejectionReason; Waiting has no active Approval"
      - "held is true only while the project is Paused; on resume held is cleared and an approved-but-unscheduled item returns to Waiting with its approval invalidated"

  - name: Approval
    description: An immutable decision-bound approval record for one ReviewItem version.
    attributes:
      - {name: approvalId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: itemId, type: identifier, required: true}
      - {name: version, type: integer, required: true, min: 1}
      - {name: contentHash, type: string, required: true}
      - {name: approvedAt, type: timestamp, required: true}
      - {name: scheduledAt, type: timestamp, required: false}
      - {name: state, type: enum, required: true, values: [Active, Invalidated]}
      - {name: invalidatedAt, type: timestamp, required: false}
    constraints:
      - "one Approval is active per (itemId, version, contentHash); it binds that exact tuple and never another version"
      - "an edit, rejection or pause-return invalidates the active Approval (state Invalidated, invalidatedAt set); history rows are kept and never deleted"
      - "an Approval is never created for a ReviewItem not in Waiting or for a stale hash/version"

  - name: Authorization
    description: A single-use, tuple-bound permission issued from an active Approval for one external action.
    attributes:
      - {name: authorizationId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: approvalId, type: identifier, required: true}
      - {name: contentHash, type: string, required: true}
      - {name: action, type: enum, required: true, values: [publish, sell, reply, refund, quality_override, over_cap]}
      - {name: subjectId, type: identifier, required: true}
      - {name: amountMinor, type: integer, required: false, min: 0}
      - {name: version, type: integer, required: true, min: 1}
      - {name: expiresAt, type: timestamp, required: true}
      - {name: singleUse, type: boolean, required: true}
      - {name: consumedAt, type: timestamp, required: false}
    constraints:
      - "valid only for the exact tuple (projectId, approvalId, contentHash, action, subjectId, version, amountMinor); amountMinor equality is checked when present and is required for refund and over_cap"
      - "issued only when the ReviewItem referenced by approvalId is Approved and its current version/contentHash match; otherwise refused with APPROVAL_STALE, APPROVAL_SCOPE_MISMATCH or APPROVAL_NOT_ACTIVE"
      - "singleUse is always true; expiresAt is 15 minutes after issue; the receiving unit consumes it atomically by setting consumedAt once and cannot reuse it"
      - "consume revalidates in the same transaction that locks the records in the global order lifecycle_state -> content_item -> review_item -> approval -> authorization: the presented tuple matches the stored Authorization exactly, the underlying Approval is still Active, the ReviewItem is still Approved at the same version and contentHash, the project is not Paused, consumedAt is null and expiresAt is in the future; any mismatch refuses (APPROVAL_STALE, APPROVAL_NOT_ACTIVE, APPROVAL_SCOPE_MISMATCH or PROJECT_PAUSED) and leaves consumedAt null"
      - "all U4 transactions touching these records acquire locks in the single global order lifecycle_state (project) -> content_item (by id) -> review_item (by itemId) -> approval (by approvalId) -> authorization (by authorizationId); no transaction locks a later table before an earlier one; any deadlock/serialization retry restarts the whole transaction and revalidates every condition, never reusing an earlier check"
      - "for refund the approval contentHash is sha256('refund:<saleId>:<amountMinor>'); refund recomputes and compares it before any provider call"
```

## Summary

Seven records. `ContentPlan`, `ContentItem`, `RenderJob` and `ContentEvaluation` make production traceable from objective through the guaranteed local renderer and the pre-approval quality gate; `ReviewItem`, `Approval` and `Authorization` make the owner's decision hash-bound, versioned, cross-project and single-use. U4 produces and approves; it never publishes to Instagram, mints a sale or applies a plan/niche change itself.
