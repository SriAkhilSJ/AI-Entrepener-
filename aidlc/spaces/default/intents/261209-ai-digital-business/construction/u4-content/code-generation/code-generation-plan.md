# Code Generation Plan — u4-content

## Summary

- Builds: the U4 Content pipeline — content plans/items, deterministic local rendering (PNG slides + animated GIF reel) with Canva fallback, five-criteria evaluation gate, the versioned hash-bound ReviewDesk, and single-use 15-minute Authorizations exposed through owner-only routes.
- Touches: `src/shared/contracts/v1.ts`, `src/foundation/db/u4-schema.ts`, `drizzle/0009_u4_content.sql`, `src/foundation/content/{hash,contentRepo,renderer,renderService,evaluator,reviewDesk,approvalGate,runtime}.ts`, `src/app/api/content/route.ts`, `src/app/api/review/route.ts`, `tests/content/`, `tests/api/u4-content.test.ts`, `tests/setup.ts`, `README.md`.
- Tests: about 75 — canonical C9/C10 hashing, schema/constraints, local PNG/GIF renderer and Canva fallback, evaluation gate, approval/edit/reject/DM/pause lifecycle, authorization tuple/single-use concurrency/expiry/refund, tenancy, NFR timing/scalability/log-shape, module-graph no public action, and route auth/validation.
- **No screens, no Instagram/payment/DM calls, no paid services.** Every model/render provider call goes through U2's ProviderHub; media only through U2 MediaStore; every record is project-scoped; U4 only issues Authorizations and never calls an external service.

## Step 1 — Data model and shared canonical hashing

- [ ] `src/shared/contracts/v1.ts`: `PublishInput` and `MediaRef` types from C10; `canonicalStringify(value)` with sorted object keys and media sorted by `order`; `publishContentHash(input)` = `sha256("publish:v1:" + canonical JSON)` (C10); `dmContentHash({to, text})` = `sha256("dm:v1:" + canonical JSON)` (C10); `refundContentHash(saleId, amountMinor)` = `sha256("refund:" + saleId + ":" + amountMinor)` (C9); generic `reviewContentHash(kind, preview)` for other review kinds; pure deterministic, reusable by U5/U6.
- [ ] `drizzle/0009_u4_content.sql`: enums (`content_format`, `content_item_state` [Draft, Evaluating, Ready, InReview, Approved, Rejected], `renderer_kind` [local, canva, gemini_omni], `render_status` [Queued, Running, Succeeded, Failed], `review_kind` [content, listing, dm_reply, plan_change, niche_change, quality_override, refund], `review_state` [Waiting, Approved, Rejected, Superseded], `approval_state` [Active, Invalidated], `authority_action` [publish, sell, reply, refund, quality_override, over_cap]); seven tables `content_plan`, `content_item`, `render_job`, `content_evaluation`, `review_item`, `approval`, `authorization` with every attribute/constraint in `functional-design/entities.md` (FR5.1-5.5, FR10.2, FR10.6, C9/C10), CHECKs for non-blank/score range/version>=1/amount>=0/held boolean/state-specific rules (Rejected requires non-blank rejection_reason; Approved requires state consistency handled by repo; Incomplete etc not applicable), indexes named in `nfr-design/performance-design.md`, partial unique index `approval_active_unique` on `(item_id, version, content_hash) WHERE state='Active'`, and unique `approval` immutability constraints.
- [ ] `src/foundation/db/u4-schema.ts`: Drizzle definitions for the seven tables matching the migration, wired into `src/db/schema.ts` and `src/foundation/db/schema.ts` like U2/U3.
- [ ] `tests/setup.ts`: `clearContentTables(db)` truncates the seven tables and is called from `freshDb`; add a `tests/content/helpers.ts` fixture (owner, two projects, two strategies/briefs via seeds or inserts, stub hub/renderer seams).
- [ ] `tests/content/schema.test.ts`: tables/columns/indexes/checks/partial unique active approval; invalid states refused; active approval uniqueness enforced.

## Step 2 — Test runner

- [ ] Record unit command: `npx vitest run tests/content tests/api/u4-content.test.ts`.

## Step 3 — Content repository (plans, items, render jobs, evaluations)

- [ ] `src/foundation/content/contentRepo.ts`: project-scoped `createPlan` (objective non-blank, <=50 pillars, <=30 calendar entries, formats valid, FR5.1), `createItem` (plan/brief/objective, format media-count rules BR4.2, affiliate disclosure line-1 rule BR4.5, `version=1`, canonical `publishContentHash`; media ids validated through U2 MediaStore for the same project), `editItem` (public-field edit increments version and recomputes hash in one transaction, returns item), `getItem`/`listItems`, `createRenderJob`/`claimRenderJob`/`finishRenderJob` (status transitions, failureReason), `recordEvaluation`/`latestPassedEvaluation` (five criteria present, passed boolean, tied to version/hash), `listRejectedForRedraft` (returns rejection reasons for next run). Every function uses `scope(projectId)` and returns NotFound for another project. Emits audit entries in the same transaction where required.
- [ ] `tests/content/contentRepo.test.ts`: plan/objective validation; three format rules; affiliate line-1 disclosure refused when missing/misplaced; project isolation on every read/write; edit bumps version+hash; render job transitions; evaluation five criteria and passed rule.

## Step 4 — Local renderer and render service

- [ ] `src/foundation/content/renderer.ts`: built-in deterministic local renderer using only Node built-ins: minimal PNG encoder (signature, IHDR/IDAT via `node:zlib` deflate, IEND) producing a real 1080x1080 image with solid background + simple 5x7 bitmap text lines (caption text) for `single_image` and ordered `carousel` slides; animated GIF89a (2-3 frames with timed caption text) for `reel`. Returns `{media: Array<{bytes, contentType, kind}>}`; no outbound call, no placeholder/script text. Renderer interface allows a stub for tests.
- [ ] `src/foundation/content/renderService.ts`: `startRender` creates RenderJob Queued and enqueues U2 `job` kind `content_render`; `runRenderJob` claims/render attempts: use Canva when `canvaHealthy` config/seam is true else local; a Canva exception falls back to local for the same item and records `renderer='local'`; Gemini Omni allowed only with an owner-approved budget flag/authorization and through ProviderHub; stores every output through U2 MediaStore with project-scoped keys and sets ContentItem media/output; records Succeeded/Failed, failureReason, durationMs, logs `content.render`, audits. Item stays Draft on failure. Never calls Canva directly outside the seam/ProviderHub.
- [ ] `tests/content/render.test.ts`: local image PNG signature and non-empty bytes; carousel 2+ PNG slides; reel GIF89a rendered media (not script/URL); Canva-disabled/failing falls back to local and still produces reel+carousel (AT38); Gemini requires budget approval; render failure leaves Draft and no review item; media stored and read via MediaStore scoped to project; rendered bytes never logged.

## Step 5 — Quality evaluation gate

- [ ] `src/foundation/content/evaluator.ts`: `evaluateItem(db, projectId, contentItemId, hub, opts)` calls one `ProviderHub.complete` capability `reasoning` with operationRef, parses output criteria `{hook, relevance, brand, quality, cta}` each 0..1, applies rubric threshold (default 0.6, rubricVersion constant), computes `passed` only if all five present and at/above threshold, records `ContentEvaluation` for current version/contentHash with failureReasons codes, logs `content.evaluate` with provider/model/cost/duration/scores (no caption), audits; refuses `EVALUATION_FAILED` for review when not passed; item state Draft on fail, Ready on pass; an edit requires a new evaluation.
- [ ] `tests/content/evaluation.test.ts`: one hub call with provider/model/cost recorded; passing evaluation sets item Ready; missing criterion refused; below-threshold criterion stores failureReasons and item stays Draft; no evaluation for stale version; log has no caption/key; hub error leaves item Draft.

## Step 6 — ReviewDesk: submit, edit, approve, reject, pause/resume, queue

- [ ] `src/foundation/content/reviewDesk.ts`:
  - `submitForReview(db, projectId, contentItemId, opts)`: requires latest passed evaluation for current version/hash (BR4.4), disclosure rule (BR4.5), complete preview (BR4.6); builds preview for kind content with caption, disclosure, linkUrl/price when present, media ids; creates/updates ReviewItem Waiting with kind content, subjectId contentItemId, version/contentHash; sets ContentItem InReview; audit + `review.item_submitted`; max preview 200 KB.
  - `listApprovalQueue(db, ownerId, {cursor, limit=50})`: owner-scoped cross-project Waiting items (and held state) in projects owned by `ownerId`, newest first, keyset cursor `(updatedAt, itemId)`, returns project name, kind, age, preview; never another owner's item; paused project items carry `held: true`.
  - `approveItem(db, ownerId, projectId, itemId, version, contentHash, scheduledAt?)`: locks ReviewItem FOR UPDATE; refuses `PROJECT_PAUSED`; requires state Waiting and exact current version/hash else `APPROVAL_STALE`; creates Approval Active bound to tuple (idempotent replay returns the existing active approval id) and sets item Approved; audit + `review.approved`.
  - `editReviewItem(db, ownerId, projectId, itemId, patch)`: allowed edits per kind (content: caption, disclosure, media, firstComment, locationId, linkUrl; dm_reply: to, text; listing/plan/niche/refund/quality_override: preview fields); any edit increments version, recomputes canonical hash with the correct formula (publish/dm/refund/generic), marks active Approval Invalidated with invalidatedAt, clears rejectionReason, sets state Waiting, updates linked ContentItem when kind content; one transaction; audit + `review.edited`.
  - `rejectItem(db, ownerId, projectId, itemId, version, contentHash, reason)`: requires non-blank single-line reason; stale tuple refused; locks item, sets Rejected + reason, invalidates active approval, audit + `review.rejected` (log reason code only).
  - `onProjectPaused` / `onProjectResumed`: transaction sets held true for Waiting and Approved-with-active-Approval-scheduledAt-null on pause; on resume clears held, keeps Waiting Waiting, sets held Approved-but-unscheduled to Waiting and invalidates active approval; idempotent.
  - Every mutation is project-scoped and writes a U1 audit entry in the same transaction; logs carry safe metadata only.
- [ ] `tests/content/review.test.ts`: submit requires passed evaluation and complete preview; affiliate missing disclosure refused; approve current version only; stale tuple refused; edit approved item increments version/hash, invalidates approval, returns Waiting, history kept; reject requires reason and stores it, next run query returns it; DM reply approval and edit invalidation with `dm:v1` hash; paused hold/resume behavior; cross-project owner queue with cursor/pagination and no other-owner leak; 100 KB preview cap/200KB limit; logs no caption/DM text.

## Step 7 — ApprovalGate authorization and consumption

- [ ] `src/foundation/content/approvalGate.ts`: `authorize(db, ownerId, req)` transaction: re-reads ReviewItem+Approval; project Paused -> `PROJECT_PAUSED`; item not Approved or approval not Active -> `APPROVAL_NOT_ACTIVE`; version/contentHash mismatch -> `APPROVAL_STALE`; project/action/subject/amount mismatch -> `APPROVAL_SCOPE_MISMATCH`; action in publish/sell/reply/refund/quality_override/over_cap; amountMinor required for refund/over_cap and equality checked; refund recomputes `refundContentHash(saleId, amountMinor)` and mismatches refused; creates Authorization with singleUse true and expiresAt=now+15min, exact tuple copy; audit + `review.authorization_issued`. `consumeAuthorization(db, ownerId, authorizationId, tuple)` atomically sets consumedAt once where consumedAt IS NULL AND expiresAt > now RETURNING; other attempts refused `AUTHORIZATION_CONSUMED` or `AUTHORIZATION_EXPIRED`; tuple mismatch refused; audit + `review.authorization_consumed`. No public action call anywhere.
- [ ] `tests/content/authorization.test.ts`: authorize only from Approved current item; stale hash/version, wrong project/action/subject/amount, non-approved, paused project all refused with exact codes; refund hash mismatch refused; authorization expires in 15 minutes; two concurrent consumes on the real transactional DB allow exactly one; consumed/expired refused; audit and log entries present.

## Step 8 — Owner-only routes and runtime seam

- [ ] `src/foundation/content/runtime.ts`: dependency seam (hub/evaluator/renderer/canvaHealth/now/logger) with test configure/reset like U3 runtime; production uses ProviderHub + local renderer + shared logger.
- [ ] `src/app/api/content/route.ts`: owner `guard(request, {write:true})` + project ownership check + strict Zod discriminated union; POST action `create_plan`, `create_item`, `render`, `evaluate`, `submit`; GET returns project plan/items state for an owned project. Another owner/project 404; no session 401; cross-origin 403; unknown fields 400.
- [ ] `src/app/api/review/route.ts`: owner guard; GET cross-project approval queue for the owner with cursor/limit (no projectId needed) returning project, item, preview, held; POST actions `approve`, `reject`, `edit`, with strict Zod bodies; another owner's item/project 404; stale/wrong code mapping to HTTP 409/400/403 as appropriate; pause hold codes.
- [ ] `tests/api/u4-content.test.ts`: no session/CSRF/unknown fields; lifecycle from plan -> item -> render -> evaluate -> submit -> queue -> approve -> authorize; cross-project queue and other-owner isolation; review edit/reject flows; route logger events.

## Step 9 — NFR verification tests

- [ ] `tests/content/nfr-verification.test.ts`: NFR17 timing tests with stubs (create <=300ms, render async job <=120s, evaluation <=10s, queue 4 projects/50 items <=500ms, approve/authorize <=200ms, 100KB hash <=10ms); NFR18 fixtures (1,000 items, 30 calendar/50 pillars, cursor page max 50, 100 versions, preview <=200KB); NFR19 security/reliability edge tests; NFR20/21 structural tests (module graph no Instagram/payment/DM imports, no cross-project table reads, media isolation, XSS caption escaped, no key/caption/DM text in logs, no secret leak); NFR22 log-shape tests for all events and refusal codes; planted provider key leak test.

## Step 10 — Docs, traceability, manifest

- [ ] README.md U4 section; `code-summary.md`; `traceability.json` generated with `--write-upstream` and every AC/NFR mapped to existing source/test files; `source-manifest.json` listing every changed application path.

## Deliberately left out

Instagram publishing, reconnect, insights and comment intake (U5); checkout, payment, refund execution, listings, delivery and privacy (U6); weekly analysis/learning loop (U7); UI screens (U8); backup/CI/deploy (U9). U4 produces and approves; it never performs a public action, sale or plan/niche change.

## Definition of done

- [ ] `npx vitest run tests/content tests/api/u4-content.test.ts` green on the real transactional database
- [ ] `npm run typecheck` and `npx eslint` clean on new/modified files
- [ ] canonical hash formulas match C9/C10 exactly and are shared by content creation and authorization checks
- [ ] local renderer produces real rendered media bytes with Canva disabled/failing; no paid service; no live external call in tests
- [ ] every U4 record is project-scoped; U1/U2/U3 existing tests stay green; no public action exists in U4
- [ ] all approval/edit/authorize/consume transactions append U1 audit entries; logs carry no key, caption, DM text, preview payload or media bytes
