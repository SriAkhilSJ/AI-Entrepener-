# Reliability Design — U4 Content

Derived from `nfr-requirements/reliability-requirements.md` and contract C9/C10.

## Canonical hashing (NFR19.8, NFR20.4)

One shared module `contracts/v1` exposes `contentHash(kind, payload)`: deterministic JSON with sorted keys and media sorted by `order`; `single_image` maps to C10 `image`; optional `altText`, `firstComment`, `locationId` are included only when present. Exact formulas:
- content/publish: `sha256("publish:v1:" + JSON.stringify(mapped PublishInput, sortedKeys, media by order))` (C10)
- dm_reply: `sha256("dm:v1:" + JSON.stringify({to, text}, sortedKeys))` (C10)
- refund: `sha256("refund:" + saleId + ":" + amountMinor)`
- other kinds: `sha256(kind + ":v1:" + JSON.stringify(preview, sortedKeys))`
The same function is used by U4 to create versions and by U5/U6 to verify; any mismatch is `APPROVAL_STALE`.

## Global lock order (NFR19.3, BR4.15)

Every U4 transaction that locks any of these records acquires locks in one global order:
1. `lifecycle_state` (project row) — `FOR SHARE` for decision transactions, `FOR UPDATE` for pause/resume hooks.
2. `content_item` (when involved) — `FOR UPDATE` ordered by `contentItemId`.
3. `review_item` — `FOR UPDATE` ordered by `itemId`.
4. `approval` — `FOR UPDATE` ordered by `approvalId`.
5. `authorization` — `FOR UPDATE` ordered by `authorizationId`.

No transaction locks a later table before an earlier one. The applicable locks are a prefix of the global order (a kind with no ContentItem row skips content_item; a new submission with no existing ReviewItem skips rows that do not exist yet):
- **approve:** lock lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` if the ReviewItem references one -> review_item `FOR UPDATE` -> approval `FOR UPDATE` rows. After all locks are held, verify the ContentItem (when present) still has the same current `version` and `contentHash` as the ReviewItem, then require Waiting and exact presented version/contentHash before creating/updating Approval and setting Approved.
- **edit:** lock lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` (kind content) or applicable subject -> review_item `FOR UPDATE` -> approval `FOR UPDATE` rows. After locks are held, apply the edit, increment version, recompute contentHash, invalidate Active approvals, clear rejection and set Waiting.
- **reject:** lock lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` if referenced -> review_item `FOR UPDATE` -> approval `FOR UPDATE` rows; after locks verify current version/contentHash and set Rejected + reason, invalidate Active approval.
- **submit:** lock lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` -> existing review_item `FOR UPDATE` if one exists -> existing approval `FOR UPDATE` rows; after locks verify the latest passed ContentEvaluation matches the ContentItem current version/contentHash and disclosure/preview, then create/update ReviewItem Waiting.
- **authorize:** lock lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` if referenced -> review_item `FOR UPDATE` -> approval `FOR UPDATE`; after locks verify the ContentItem (if present) current version/contentHash equals the ReviewItem, item Approved, approval Active and exact tuple; then insert Authorization.
- **consume:** resolve the authorization's keys (and its ReviewItem/ContentItem ids) with a non-locking read, then lock lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` if referenced -> review_item `FOR UPDATE` -> approval `FOR UPDATE` -> authorization `FOR UPDATE`; revalidate every field after the locks are held.
- **pause/resume:** lifecycle_state `FOR UPDATE` -> review_item `FOR UPDATE` ordered by itemId -> approval `FOR UPDATE` ordered by approvalId.
A deadlock or serialization retry restarts the entire transaction and repeats every lock and revalidation from scratch; no earlier validation may be reused and consumedAt is only written after all checks pass in the final committed transaction.

## Approval, edit and reject (NFR19.1, NFR19.2, NFR19.6)

- **approve:** one transaction locks lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` when referenced -> review_item `FOR UPDATE` -> approval rows `FOR UPDATE` in that order; after all locks checks ContentItem current `version`/`contentHash` equals the ReviewItem, refuses `PROJECT_PAUSED`, requires state `Waiting` and exact presented `version`/`contentHash` equal the current row else `APPROVAL_STALE`; creates `approval` Active for that tuple and sets `review_item.state = Approved`. Replaying the same tuple returns the existing active approval idempotently.
- **edit:** one transaction locks lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` (kind content) -> review_item `FOR UPDATE` -> active approval rows `FOR UPDATE`; after locks any edit to caption, disclosure, price, link, listing or DM response increments `version`, recomputes `contentHash` (publish/dm/refund/generic formula), marks every Active approval `Invalidated` with `invalidatedAt`, clears rejection, sets state `Waiting`, and updates `updatedAt`. One transaction, so a reader never sees an edited payload with the old active approval.
- **reject:** one transaction locks lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` when referenced -> review_item `FOR UPDATE` -> approval rows `FOR UPDATE`; requires a non-blank single-line reason and verifies current version/contentHash after locks; sets `state = Rejected`, stores `rejectionReason`, invalidates active approval. Redraft query returns latest rejected items with reason to the next run.
- **submit:** one transaction locks lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` -> existing review_item `FOR UPDATE` if present -> existing approval rows `FOR UPDATE`; after locks verifies the latest passed ContentEvaluation matches the ContentItem current `version` and `contentHash` and disclosure/preview, then creates/updates ReviewItem Waiting.

## Authorization (NFR19.3, NFR19.9)

- **authorize:** one transaction locks lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` when referenced -> review_item `FOR UPDATE` -> approval `FOR UPDATE`; after locks verifies ContentItem current version/contentHash equals ReviewItem, refuses `PROJECT_PAUSED`, `APPROVAL_NOT_ACTIVE` unless item Approved and approval Active, `APPROVAL_STALE` on hash/version mismatch, `APPROVAL_SCOPE_MISMATCH` on project/action/subject/amount mismatch, and for refund recomputes `sha256("refund:<saleId>:<amountMinor>")`. Inserts `authorization` with `singleUse = true`, `expiresAt = now + 15 minutes`, exact tuple copy.
- **consume:** one transaction locks lifecycle_state `FOR SHARE` -> content_item `FOR UPDATE` when referenced -> review_item `FOR UPDATE` -> approval `FOR UPDATE` -> authorization `FOR UPDATE`, then revalidates after locks: presented tuple equals the stored Authorization exactly; Approval state is still `Active`; ReviewItem state is still `Approved` with the same version and contentHash; ContentItem (when present) current version/contentHash still equals ReviewItem; the project lifecycle is not `Paused`; `consumedAt` is null; `expiresAt > now`. Only after all checks pass, set `consumedAt = now` once and commit. Under two concurrent requests exactly one passes and the other receives `AUTHORIZATION_CONSUMED`; an authorization issued before an edit, approval invalidation or pause is refused `APPROVAL_STALE` / `APPROVAL_NOT_ACTIVE` / `PROJECT_PAUSED` and consumedAt stays null; expired receives `AUTHORIZATION_EXPIRED`. An edit racing with consume cannot deadlock: both lock content_item then review_item then approval in the same order, and consume locks authorization last; whichever commits first, consume revalidates after acquiring locks and never consumes a stale authorization. U4 exposes `consumeAuthorization` for receiving units; U4 never calls the external service.
- No code path returns or consumes an Authorization for a stale item, invalidated approval, paused project or a different amount/project.

## Render and evaluation (NFR19.4, NFR19.5)

- **Render job:** `content_render` job transitions `Queued -> Running -> Succeeded/Failed`; tries Canva only if Canva config says OAuth/entitlement/export healthy, otherwise local; a Canva exception falls back to local for the same item and records renderer `local` in `content.render`. Local renderer produces real media bytes: PNG slides for image/carousel and a Reel-compatible MP4 video (H.264/AVC `avc1` video stream, `video/mp4`, vertical frames, encoded through the free bundled `h264-mp4-encoder` WASM module) for reel, stored via U2 MediaStore under `projects/<projectId>/...`. A GIF is never stored or labelled as a reel. A render failure records failureReason and leaves item Draft; no review submit.
- **Evaluation gate:** submit to ReviewDesk runs one transaction that verifies the latest `content_evaluation` row for the current `contentItemId`, `version`, `contentHash` has `passed=true` and all five criteria present; otherwise refuses `EVALUATION_REQUIRED`/`EVALUATION_FAILED`. Failed evaluation stores failureReasons; item stays Draft.
- **Disclosure gate:** affiliate item requires non-blank disclosure and caption line 1 equal to it; checked at create/edit and again at submit/approve (defence in depth).

## Paused hold (NFR19.7)

- **pause hook:** when U1 lifecycle becomes Paused, ReviewDesk sets `held=true` for Waiting items and Approved items whose active Approval has `scheduledAt IS NULL`; no publish authorization is issued while Paused (`PROJECT_PAUSED`).
- **resume hook:** clears `held`, keeps Waiting as Waiting, and for held Approved-but-unscheduled items sets `state=Waiting` and invalidates active Approval (`Invalidated`, `invalidatedAt`). Approved-scheduled items keep their approval but no authorization is issued until resume.
