# Reliability Design — U4 Content

Derived from `nfr-requirements/reliability-requirements.md` and contract C9/C10.

## Canonical hashing (NFR19.8, NFR20.4)

One shared module `contracts/v1` exposes `contentHash(kind, payload)`: deterministic JSON with sorted keys and media sorted by `order`. Exact formulas:
- content/publish: `sha256("publish:v1:" + JSON.stringify(payload, sortedKeys, media by order))` (C10)
- dm_reply: `sha256("dm:v1:" + JSON.stringify({to, text}, sortedKeys))` (C10)
- refund: `sha256("refund:" + saleId + ":" + amountMinor)`
- other kinds: `sha256(kind + ":v1:" + JSON.stringify(preview, sortedKeys))`
The same function is used by U4 to create versions and by U5/U6 to verify; any mismatch is `APPROVAL_STALE`.

## Approval, edit and reject (NFR19.1, NFR19.2, NFR19.6)

- **approve:** transaction locks the `review_item` row `FOR UPDATE`; if project Paused -> `PROJECT_PAUSED`; requires state `Waiting`, `version` and `contentHash` equal the current row; creates `approval` Active for that tuple (state Approved too) and sets `review_item.state = Approved`. Replaying the same tuple returns the existing active approval idempotently. A stale tuple is refused `APPROVAL_STALE`.
- **edit:** transaction locks the item; any edit to caption, disclosure, price, link, listing or DM response increments `version`, recomputes `contentHash`, marks every Active approval `Invalidated` with `invalidatedAt`, clears rejection, sets state `Waiting`, and updates `updatedAt`. One transaction, so a reader never sees an edited payload with the old active approval.
- **reject:** requires a non-blank single-line reason; locks item, sets `state = Rejected`, stores `rejectionReason`, invalidates active approval. Redraft query returns latest rejected items with reason to the next run.

## Authorization (NFR19.3, NFR19.9)

- **authorize:** transaction reads approval + item; refuses `PROJECT_PAUSED`, `APPROVAL_NOT_ACTIVE` unless item Approved and approval Active, `APPROVAL_STALE` on hash/version mismatch, `APPROVAL_SCOPE_MISMATCH` on project/action/subject/amount mismatch, and for refund recomputes `sha256("refund:<saleId>:<amountMinor>")`. Creates `authorization` with `singleUse = true`, `expiresAt = now + 15 minutes`, exact tuple copy.
- **consume:** one transaction locks the Authorization, its Approval and the ReviewItem (`FOR UPDATE` in consistent order), then revalidates: presented tuple equals the stored Authorization exactly; Approval state is still `Active`; ReviewItem state is still `Approved` with the same version and contentHash; the project lifecycle is not `Paused`; `consumedAt` is null; `expiresAt > now`. Only after all checks pass, set `consumedAt = now` once and commit. Under two concurrent requests exactly one passes and the other receives `AUTHORIZATION_CONSUMED`; an authorization issued before an edit, approval invalidation or pause is refused `APPROVAL_STALE` / `APPROVAL_NOT_ACTIVE` / `PROJECT_PAUSED` and consumedAt stays null; expired receives `AUTHORIZATION_EXPIRED`. U4 exposes `consumeAuthorization` for receiving units; U4 never calls the external service.
- No code path returns or consumes an Authorization for a stale item, invalidated approval, paused project or a different amount/project.

## Render and evaluation (NFR19.4, NFR19.5)

- **Render job:** `content_render` job transitions `Queued -> Running -> Succeeded/Failed`; tries Canva only if Canva config says OAuth/entitlement/export healthy, otherwise local; a Canva exception falls back to local for the same item and records renderer `local` in `content.render`. Local renderer produces real media bytes: PNG slides for image/carousel and a Reel-compatible MP4 video (H.264/AVC `avc1` video stream, `video/mp4`, vertical frames, encoded through the free bundled `h264-mp4-encoder` WASM module) for reel, stored via U2 MediaStore under `projects/<projectId>/...`. A GIF is never stored or labelled as a reel. A render failure records failureReason and leaves item Draft; no review submit.
- **Evaluation gate:** submit to ReviewDesk runs one transaction that verifies the latest `content_evaluation` row for the current `contentItemId`, `version`, `contentHash` has `passed=true` and all five criteria present; otherwise refuses `EVALUATION_REQUIRED`/`EVALUATION_FAILED`. Failed evaluation stores failureReasons; item stays Draft.
- **Disclosure gate:** affiliate item requires non-blank disclosure and caption line 1 equal to it; checked at create/edit and again at submit/approve (defence in depth).

## Paused hold (NFR19.7)

- **pause hook:** when U1 lifecycle becomes Paused, ReviewDesk sets `held=true` for Waiting items and Approved items whose active Approval has `scheduledAt IS NULL`; no publish authorization is issued while Paused (`PROJECT_PAUSED`).
- **resume hook:** clears `held`, keeps Waiting as Waiting, and for held Approved-but-unscheduled items sets `state=Waiting` and invalidates active Approval (`Invalidated`, `invalidatedAt`). Approved-scheduled items keep their approval but no authorization is issued until resume.
