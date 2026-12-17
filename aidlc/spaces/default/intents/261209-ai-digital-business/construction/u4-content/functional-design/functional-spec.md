# Functional Specification — U4 Content

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic.

Stories implemented here: **US3.1** (approve across projects), **US7.1** (produce content), **US8.1** (publish and reconnect - U4 supplies the approved version and authorization; publishing, retry and insights belong to U5).

## Workflows

### W1 — Plan and produce content

1. ContentStudio creates a `ContentPlan` for a project from its strategy and creative brief: a non-blank objective, pillars, calendar entries (date + format) and campaigns (BR4.1). U3's `CreativeBrief` is consumed read-only by `briefId`; U4 does not write U3 tables.
2. From the plan and a brief, ContentStudio creates `ContentItem` rows for the three formats: `single_image`, `carousel` and `reel`. Each item is in `Draft`, carries its non-blank objective, caption, media slots and - for an affiliate item - its own disclosure (BR4.1, BR4.2, BR4.5).
3. For each item, ContentStudio runs a `RenderJob` (`Queued` -> `Running` -> `Succeeded` or `Failed`). Renderer selection follows BR4.3: attempt Canva only when OAuth, API entitlement and export testing pass; otherwise use the local renderer. A Canva failure falls back to local rendering for the same item as an availability fallback, never as a cost downgrade. The local renderer produces PNG media (`image/png`) for image and carousel slides and a Reel-compatible MP4 video (`video/mp4`, H.264/AVC `avc1` video stream, vertical 9:16 frames) for a reel; an animated GIF is never labelled as a reel. Gemini Omni video is used only after owner budget approval and through ProviderHub/Ledger. Output media is stored through U2's MediaStore under the project; the renderer actually used is recorded (BR4.3).
4. A failed render records `failureReason`, leaves the item in `Draft`, and never submits it for review. A succeeded reel has validated MP4/H.264 rendered video media (not a script, not a GIF); a carousel has ordered PNG slides; an image has one PNG media entry (BR4.2).
5. ContentStudio evaluates the current version through a `ContentEvaluation`: hook, relevance, brand, quality and CTA are all present and scored against the rubric (BR4.4). If any criterion fails, `passed` is false, `failureReasons` are recorded and the item stays out of review in `Draft` for redraft. If all pass, the item is `Ready` for the exact version/contentHash.
6. ContentStudio submits a `Ready` item to ReviewDesk: a `ReviewItem` of kind `content` is created or updated with version, canonical `contentHash` (C10 `publish:v1` canonical payload) and complete preview (caption, disclosure, price/link when applicable) in state `Waiting` (BR4.6, BR4.7). The C10 payload maps `single_image -> image`, `carousel -> carousel`, `reel -> reel`, includes sorted-key JSON of all C10 fields (`kind`, `caption`, `media` sorted by order with `altText` when present, `firstComment` when present, `locationId` when present; absent optional fields omitted) so U5 computes identical bytes and hash. The `ContentItem` enters `InReview`.
7. An edit to any public field after submission (caption, disclosure, media, price, link, listing or DM response) increments the version, recomputes the content hash, invalidates any active approval and returns the item to `Waiting` (BR4.8). A reel or carousel edit that changes media requires a new render/evaluation before review.

### W2 — Approve, reject and edit across projects

1. The owner opens the single Approvals surface. ReviewDesk returns only the owner's projects' `Waiting` items across all projects, with project, kind, age and preview: caption, `#ad` disclosure, listing price/what the buyer receives/real `/go` or `/buy` link, or plan/niche proposal with evidence (BR4.6, BR4.14).
2. **Approve.** Approve requires the exact current `itemId`, `version` and `contentHash`. ReviewDesk records an `Approval` in state `Active` bound to that tuple (with optional `scheduledAt`) and sets the `ReviewItem` to `Approved` (BR4.7). The previous version or a later edit is never covered by this approval. Approving does not publish: U5 reads the approval/authorization to publish.
3. **Edit.** Saving an edit increments `version` by one, recomputes `contentHash` from the canonical payload, marks the active `Approval` `Invalidated` (kept in history), clears rejection and sets state `Waiting` (BR4.8). For a `dm_reply` item the hash is `sha256('dm:v1:' + JSON.stringify({to, text}))` over the full response, covering the text itself and not just the shared link (BR4.10).
4. **Reject.** Reject requires one non-blank line of reason. ReviewDesk sets state `Rejected` and stores `rejectionReason`. The next content run for that project reads the reason and redrafts a new version or item (BR4.9).
5. **DM responses.** A `dm_reply` ReviewItem is approved and versioned as the whole response text and recipient (BR4.10); any edit invalidates the approval and returns it to `Waiting` (BR4.8).
6. **Plan and niche changes.** A `plan_change` or `niche_change` ReviewItem preview carries the proposed change and evidence. The owner's approval records the decision only; the owning unit (U7/U1) applies it and U4 never writes a plan change or the project niche (BR4.13).
7. **Pause and resume.** When the project lifecycle is `Paused`, ReviewDesk holds its `Waiting` items and approved-but-unscheduled items (`held = true`), refuses new approvals and refuses action authorizations; no item of that project can publish. On resume `held` is cleared, `Waiting` items stay `Waiting`, and approved-but-unscheduled items return to `Waiting` with their `Approval` invalidated (BR4.11).

### W3 — Authorize an external action

1. A receiving unit (U5 publish/reply, U6 sell/refund, U2 over-cap/quality override) calls `ApprovalGate.authorize(req)` with `projectId`, `approvalId`, `contentHash`, `action`, `subjectId` and, for refund/over_cap, `amountMinor`.
2. ReviewDesk re-reads the ReviewItem behind the approval and requires state `Approved` with matching current version and contentHash. A hash/version mismatch is refused `APPROVAL_STALE`; a project, action, subject or amount mismatch is `APPROVAL_SCOPE_MISMATCH`; anything not Approved is `APPROVAL_NOT_ACTIVE`; a paused project is `PROJECT_PAUSED` (BR4.11, BR4.12).
3. On success ReviewDesk creates an `Authorization` bound to the exact tuple `(projectId, approvalId, contentHash, action, subjectId, version, amountMinor)`, `singleUse = true`, `expiresAt = now + 15 minutes`, action in `publish | sell | reply | refund | quality_override | over_cap`. For refund the contentHash is `sha256('refund:<saleId>:<amountMinor>')`; U6 recomputes and compares it before any provider call (BR4.12).
4. The receiving unit calls `consumeAuthorization` in a single transaction that acquires locks in the global order — `lifecycle_state` (project) -> `content_item` -> `review_item` -> `approval` -> `authorization` — and revalidates the exact tuple `(projectId, approvalId, contentHash, action, subjectId, version, amountMinor)`, that the Approval is still Active, the ReviewItem is still Approved at the same version/contentHash, the project is not Paused, consumedAt is null and expiresAt is in the future; only then sets `consumedAt` once. An authorization issued before an edit, an approval invalidation, a pause, expiry, consumption or any tuple mismatch is refused and consumedAt stays null. Every approve, edit, reject, submit, authorize, consume and pause/resume transaction uses that same global lock order (BR4.15), and any deadlock/serialization retry restarts the whole transaction and repeats every check. U4 itself never calls Instagram, a payment provider or a DM caller (BR4.14).

## Lock order for decision transactions

Every `approve`, `edit`, `reject`, `submit`, `authorize`, `consume` and `pause`/`resume` transaction acquires locks only in this order: `lifecycle_state` (project) -> `content_item` -> `review_item` -> `approval` -> `authorization` (later tables skipped only when the operation has no such row; never reversed). Approve, edit, reject, submit, authorize and consume lock the applicable prefix through `content_item` before `review_item` and `approval`, and check the ContentItem's current `version` and `contentHash` against the ReviewItem after the locks are held. A deadlock or serialization retry restarts the whole transaction and repeats every lock and check.

## State machines

### ContentItem

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Evaluating : render succeeded
  Evaluating --> Ready : evaluation passed
  Evaluating --> Draft : evaluation failed - reasons stored
  Ready --> InReview : submitted to ReviewDesk
  InReview --> Approved : owner approves current version
  InReview --> Rejected : owner rejects with one-line reason
  Rejected --> Draft : next run redrafts from reason
  InReview --> InReview : edit - version plus one and Waiting again
  Approved --> InReview : edit - approval invalidated and Waiting again
```

### RenderJob

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Running
  Running --> Succeeded : output media stored
  Running --> Failed : failureReason recorded
  Failed --> Queued : retry - local fallback or same allowed renderer
```

### ReviewItem

```mermaid
stateDiagram-v2
  [*] --> Waiting
  Waiting --> Approved : approve current version and hash
  Waiting --> Rejected : reject with one-line reason
  Approved --> Waiting : edit or pause-resume - approval invalidated
  Rejected --> Waiting : edit or redraft
  Waiting --> Superseded : replaced by a newer item
  Approved --> Superseded : replaced by a newer item
  Superseded --> [*]
```

### Authorization

```mermaid
stateDiagram-v2
  [*] --> Active : issued from Approved item - 15 minutes single use
  Active --> Consumed : receiving unit sets consumedAt once
  Active --> Expired : 15 minutes pass or project pauses
  Consumed --> [*]
  Expired --> [*]
```

## Derived ER diagram

```mermaid
erDiagram
  ContentPlan ||--o{ ContentItem : plans
  ContentItem ||--o{ RenderJob : renders
  ContentItem ||--o{ ContentEvaluation : evaluates
  ContentItem ||--o| ReviewItem : submitted_as
  ReviewItem ||--o{ Approval : approves_version
  Approval ||--o{ Authorization : issues
```

## Derived rules summary

| Rule | Outcome |
|---|---|
| BR4.1 | every item tied to a plan and objective |
| BR4.2 | three formats; reel is rendered media, never a script |
| BR4.3 | local rendering guaranteed; Canva conditional; Gemini budget-approved |
| BR4.4 | evaluate hook, relevance, brand, quality, CTA before owner sees it |
| BR4.5 | affiliate post carries its own disclosure on line 1 |
| BR4.6 | one cross-project queue with complete preview |
| BR4.7 | approval binds one version and content hash |
| BR4.8 | any edit invalidates approval and returns to Waiting |
| BR4.9 | reject needs one-line reason; next run redrafts |
| BR4.10 | DM response approved and versioned as a whole |
| BR4.11 | paused project holds items; resume returns to Waiting |
| BR4.12 | single-use 15-minute tuple-bound authorization |
| BR4.13 | plan/niche preview has evidence; U4 never applies it |
| BR4.14 | project-scoped records; U4 performs no public action |
| BR4.15 | one global lock order for all decision transactions |

## Edge cases

- **Canva disabled or its export fails:** local rendering produces the reel/carousel/image; the RenderJob records the local renderer and the item is still evaluated and can be approved (AT38).
- **A failed evaluation:** item stays Draft with `failureReasons`; it never appears on Approvals and is redrafted on the next run.
- **Edit an approved caption or DM response:** version increments, new content hash, active Approval becomes Invalidated, state returns to Waiting; old versions stay in history but cannot authorize anything.
- **Approve an item while another version is current:** refused with `APPROVAL_STALE`; only the current version can be approved.
- **Authorization presented after 15 minutes or after edit:** refused; a consumed authorization cannot be reused.
- **Authorization issued before an edit or a pause:** the edit invalidates the Approval and the pause sets PROJECT_PAUSED; consuming that previously issued authorization revalidates the Approval/item/project and refuses, leaving consumedAt null.
- **Local reel:** the built-in renderer produces an MP4 video with an H.264/AVC (`avc1`) video stream and vertical frames; tests parse the MP4 boxes and assert `video/mp4` metadata; a GIF is never accepted as a reel.
- **Cross-unit publish hash:** `single_image` maps to C10 `image`; the canonical payload includes `altText`, `firstComment` and `locationId` when present and omits absent optionals; U5 computes the same bytes and hash from the same PublishInput.
- **Refund amount changed after approval:** refund recomputes `sha256('refund:<saleId>:<amountMinor>')` and the mismatch refuses `APPROVAL_STALE` or `APPROVAL_SCOPE_MISMATCH`; amount equality is checked.
- **Paused project:** waiting and approved-but-unscheduled items are held; approvals and authorizations are refused; on resume approved-but-unscheduled items return to Waiting and need approval again.
- **Plan or niche change approved:** U4 records the approval; U7/U1 applies it. U4 never writes the PlanChange or the project niche.
- **Edit racing with consume:** all decision transactions lock in the order lifecycle_state -> content_item -> review_item -> approval -> authorization, so an edit (ReviewItem first) and a consume (Authorization last) cannot deadlock; a consume that waited for an edit revalidates after the edit commits and refuses the now-stale authorization with consumedAt null. A deadlock/serialization retry restarts the entire transaction and never reuses a pre-retry validation.
- **Publishing, retry and insights:** belong to U5; U4 only supplies the approved ContentItem, ReviewItem, Approval and Authorization.
