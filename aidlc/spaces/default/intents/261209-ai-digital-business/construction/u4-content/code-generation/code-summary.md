# Code Summary — u4-content

**Stage:** code-generation · **Unit:** u4-content · **Date:** 2026-12-14 · **Version:** 1

Methodology: **test-after** (team contract), scope `mvp`, strategy `standard`. Every layer was implemented and then its tests were written and run against the real in-process Postgres (PGlite). No screens/browser tests; no live provider, Canva, Instagram or payment call; ProviderHub, Canva and renderer seams are stubbed in tests.

---

## 1. Files created / modified

### Shared hashing and data model

| File | What it holds |
|---|---|
| `src/shared/contracts/v1.ts` | C10/C9 canonical hashing: `PublishInput`/`MediaRef`/`ContentFormat`, explicit `single_image -> image` mapping, canonical sorted-key JSON with media sorted by order and optional `altText`/`firstComment`/`locationId` included only when present, `publishContentHash`, `dmContentHash`, `refundContentHash`, `reviewContentHash`, `hashForReview`, exported fixed cross-unit test vectors `CONTRACT_HASH_VECTORS_V1`. |
| `drizzle/0009_u4_content.sql` | Additive migration: eight enums, seven tables (`content_plan`, `content_item`, `render_job`, `content_evaluation`, `review_item`, `approval`, `authorization`), all checks, FKs, performance indexes, partial unique `approval_active_unique` on `(item_id, version, content_hash) WHERE state='Active'`, immutable approval guard trigger. |
| `src/foundation/db/u4-schema.ts`, `src/db/schema.ts`, `src/foundation/db/schema.ts` | Drizzle definitions for the seven tables and enums, wired into the shared schema map and exports. |
| `tests/setup.ts` | `clearContentTables(db)` truncates the seven U4 tables and is called from `freshDb`. |
| `package.json`, `package-lock.json` | Added free `h264-mp4-encoder` (bundled WASM H.264/MP4 encoder, no outbound call, no paid service). |

### Content, rendering, evaluation, review and authorization

| File | Responsibility |
|---|---|
| `src/foundation/content/contentRepo.ts` | Project-scoped plans/items/render jobs/evaluations: `createPlan` (objective, <=50 pillars, <=30 calendar), `createItem` (format media rules, reel video/mp4 kind reel validation, affiliate line-1 disclosure, canonical publish hash, MediaStore media ownership), `editItem` (version/hash bump, audit), reads/list, render job transitions, `recordEvaluation`/`latestPassedEvaluation`, `listRejectedForRedraft`, retry helpers; every query uses `scope(projectId)`. |
| `src/foundation/content/renderer.ts` | Deterministic local renderer: real 1080x1080 PNG (zlib IDAT, 5x7 bitmap caption text) for image/carousel slides; real Reel-compatible MP4 via `h264-mp4-encoder` (1080x1920 vertical, 24fps, 24 frames, H.264/AVC `avc1`, `video/mp4`) for reels; `inspectMp4`/`isValidH264Mp4`/`isPng`; GIF/script/URL rejected. |
| `src/foundation/content/renderService.ts` | `startRender` creates RenderJob Queued + U2 `content_render` job; `runRenderJob` uses Canva when healthy, falls back to local on Canva failure, allows Gemini Omni only with owner budget approval through ProviderHub, validates reel MP4/H.264 before storing, stores media via U2 MediaStore project keys, updates item version/hash/state, logs `content.render` with no bytes/caption, audits. |
| `src/foundation/content/evaluator.ts` | `evaluateItem` one reasoning `ProviderHub.complete` call; parses hook/relevance/brand/quality/CTA, threshold 0.6/rubric `content-rubric-v1`, `passed` only when all five present and meet threshold; records ContentEvaluation with failureReasons; item Ready/Draft; refuses stale version; logs `content.evaluate` with provider/model/cost/duration/scores and audit; no caption in logs. |
| `src/foundation/content/reviewDesk.ts` | Submit (requires passed evaluation for current version/hash, affiliate line-1 disclosure, complete preview <=200KB), owner cross-project Approvals queue with keyset cursor max 50, approve (exact current version/hash, idempotent active approval replay, Approval bound tuple), edit (increments version, recomputes C9/C10/generic hash, invalidates approvals kept in history, clears rejection, returns Waiting, updates ContentItem), reject (one-line reason), DM reply `dm:v1` hash, pause/resume held semantics, non-content submit seam; U1 audit and safe logs in every mutation; global lock order applied. |
| `src/foundation/content/approvalGate.ts` | `authorize` from Approved current item (project/action/subject/amount/version/hash checks, APPROVAL_STALE/SCOPE_MISMATCH/NOT_ACTIVE/PROJECT_PAUSED, refund hash recompute, 15-minute single-use Authorization), `consumeAuthorization` transactions lock in global order lifecycle_state -> content_item -> review_item -> approval -> authorization, revalidate every field including ContentItem current version/hash, Approval Active, item Approved, project not Paused, consumedAt null, expiresAt > now, set consumedAt once; retry wrapper restarts whole transaction and revalidates; never calls an external service. |
| `src/foundation/content/runtime.ts` | Route dependency seam (hub/evaluator/renderer/canvaHealth/now/logger) with test configure/reset. |
| `src/app/api/content/route.ts` | Owner-only POST `create_plan`/`create_item`/`render`/`evaluate`/`submit`, GET project plans/items; shared guard, strict Zod, project ownership, 401/403/404/400 mapping. |
| `src/app/api/review/route.ts` | Owner-only GET cross-project queue (cursor/limit), POST `approve`/`reject`/`edit`; strict Zod, refusal-code mapping, audit/log safe metadata. |
| `src/app/api/tick/route.ts`, `src/foundation/jobs/runner.ts` | Production worker path: `runNextContentRenderJob` claims only `content_render` U2 jobs (optional kind filter in runner), runs `runRenderJob`, requeues Failed RenderJobs on retryable attempts, marks U2 job succeeded/failed through `runNext`; `POST /api/tick` drains up to 5 queued render jobs per tick. |
| `src/app/api/projects/[id]/lifecycle/route.ts`, `src/foundation/project/repo.ts` | Real lifecycle transitions pass an `onTransition` hook into the U1 `setLifecycle` transaction so U4 `applyLifecycleHooksInTransaction` holds/resumes items atomically with the lifecycle_state commit; hook failure rolls back the transition. Resume runs on every transition into Active (including Paused -> Error -> Active). |
| `src/shared/logger.ts` | One-line redaction regex boundary fix so safe fields like `passed`/`authorizationId` are visible while password/token/secret/key remain masked. |

### Tests

| File | Tests | Covers |
|---|---|---|
| `tests/content/hash.test.ts` | 22 | C10/C9 vectors, format mapping, all C10 fields, optional absent/present, sorted keys, media order, determinism, timing |
| `tests/content/schema.test.ts` | 16 | seven tables/enums/indexes/checks/partial unique active approval/guard trigger |
| `tests/content/contentRepo.test.ts` | 22 | plans/items/formats/affiliate disclosure/edit hashing/isolation/render transitions/evaluation storage/redraft |
| `tests/content/render.test.ts` | 16 | real PNG and MP4/H.264 reel bytes and metadata, carousel slides, Canva fallback AT38, Gemini budget, GIF/script rejection, landscape/too-short MP4 rejection, failure leaves Draft, MediaStore isolation, worker retry requeue-then-succeed, retry exhaustion, malformed payload |
| `tests/content/evaluation.test.ts` | 10 | five criteria, threshold, failure reasons, stale version, provider/model/cost logs, no leak |
| `tests/content/review.test.ts` | 20 | submit gate/preview/disclosure, approve exact tuple, edit invalidation/history, edited version cannot queue/approve until re-evaluated, newer failed evaluation supersedes item/invalidates approval, reject reason/redraft, DM approval/edit, pause/resume hold + ContentItem state, queue isolation/pagination, XSS/preview cap |
| `tests/content/authorization.test.ts` | 12 | authorize/consume tuple checks, refund hash, over_cap approved-amount binding, 15m expiry, stale-after-edit, stale-after-pause, concurrent single-use consume, edit-vs-consume deterministic and Promise.all races, retry revalidation, audit/logs; PGlite single-connection limitation documented |
| `tests/content/nfr-verification.test.ts` | 23 | NFR17 timing, NFR18 scalability fixtures, NFR19 edge cases incl. edit re-evaluation gate, NFR20/21 structural/security/module-graph/leak tests, NFR22 all log shapes/refusal codes, cross-unit vectors, Reel MP4 validation |
| `tests/api/u4-content.test.ts` | 10 | no session/CSRF/validation, full flow through POST render + POST /api/tick worker, cross-project queue/isolation, review edit/reject, real lifecycle pause/resume route wiring + stale authorization, atomic hook rollback, Paused->Error->Active cleanup, resume-consume race, route logger |
| `tests/api/u4-tick-worker.test.ts` | 2 | queued content_render jobs still drain when tick returns an error or throws; error response carries contentRenderJobs |
| `tests/content/helpers.ts` | fixture | owner/two projects/second owner, strategy+brief fixtures, stub hub/renderer seams |

Unit run: `npx vitest run tests/content tests/api/u4-content.test.ts tests/api/u4-tick-worker.test.ts` — **10 files, 153 tests passed**.

## 2. Key implementation decisions

- **Canonical bytes are shared:** one module in `src/shared/contracts/v1.ts` maps `single_image -> image`, includes every C10 field when present, omits absent optionals, sorts keys at every level and media by order; fixed vectors pin U5/U6 compatibility. Refund hash follows C9 and DM hash follows the C10 literal `JSON.stringify({to, text})` order (to then text, not sorted); tests assert the literal bytes and digest.
- **Reel is real video:** local renderer produces MP4 with H.264/AVC `avc1` via the free bundled `h264-mp4-encoder` WASM module (1080x1920, 24 frames, 24fps); render validation requires `video/mp4` with `avc1`, exact 1080x1920 dimensions, duration >=1s and frameCount >=24, so landscape/too-short provider media is refused; tests parse `ftyp`/`moov`/`avc1`/track metadata and verify `video/mp4` in MediaStore. PNG slides use Node zlib. GIF or script for a reel is refused at render.
- **Edited content needs fresh evaluation:** editReviewItem bumps version/hash and returns Waiting, but listApprovalQueue excludes content items without a passed evaluation for the exact new version/hash; approveItem, authorize and consume re-check that evaluation after locks and refuse EVALUATION_REQUIRED/EVALUATION_FAILED. Re-evaluating the edited version restores queue/approval/authorization.
- **Production render worker and atomic lifecycle hooks:** `POST /api/tick` drains up to 5 queued `content_render` jobs via `runNextContentRenderJob` even when tick errors or throws, returning `contentRenderJobs`; Failed RenderJobs are requeued while U2 attempts remain and retry exhaustion closes the U2 job failed; malformed payloads fail non-retryably. U1 `setLifecycle` accepts an `onTransition` hook committed/rolled back in the lifecycle transaction; U4 pause/resume holds and invalidation are atomic with the lifecycle state, and every transition into Active (including Paused -> Error -> Active) resumes/cleans holds. Resume moves linked ContentItems of approved-unscheduled items back to InReview.
- **Consistent latest-evaluation rule:** queue, submit, approve, authorize and consume all use the latest evaluation for the current version/hash; a newer failed re-evaluation supersedes any Waiting/Approved ReviewItem and invalidates active approvals, leaving ContentItem Draft coherently.
- **over_cap and listing preview guards:** over_cap authorization requires the approved ReviewItem preview to carry a numeric non-negative integer `amountMinor` equal to the request (missing/non-numeric/unequal => APPROVAL_SCOPE_MISMATCH; submit validates when present/over_cap); listing previews require a `disclosure` field (null or valid affiliate line-1 disclosure).
- **Global lock order BR4.15:** `lifecycle_state` -> `content_item` -> `review_item` -> `approval` -> `authorization`; approve/edit/reject/submit/authorize/consume lock the applicable prefix through `content_item` before `review_item` and `approval` and verify ContentItem version/hash against ReviewItem after locks; consume locks authorization last and revalidates every field before setting `consumedAt`. Retry wrapper restarts the whole transaction and repeats all validation.
- **Stale authorizations are unusable:** consume checks exact tuple, Approval Active, item Approved at same version/hash, ContentItem current version/hash, project not Paused, consumedAt null and unexpired in one transaction; edit and pause make previously issued authorizations fail closed. Concurrency tests cover deterministic and unordered edit-vs-consume races.
- **Approval is hash-bound:** approve checks exact version/contentHash after locks, creates an Approval Active bound to the tuple (idempotent replay) and marks item Approved; edit increments version, recomputes the right hash, invalidates approvals (kept in history) and returns Waiting.
- **Tenancy and audit everywhere:** every repository function scopes by project; another project/owner is NotFound; every decision/edit/auth mutation appends a U1 audit entry in the same transaction. Logs carry ids/codes/counts/hashes only; a planted-key log test covers render/evaluate/review/authorization paths.
- **No public actions:** U4 has no Instagram, payment, DM or provider-client direct calls; module-graph test enforces it. Metrics/media only through U2 ports; U1 project lifecycle is read for pause checks.

## 3. Deviations from the plan

- `tests/content/authorization.test.ts` has 12 tests and `review.test.ts` 20; overall 153 tests vs the "about 80" estimate, because the required concurrency/race, NFR scalability fixtures, structural tests, worker retries, lifecycle atomicity and log-shape tests were added.
- **PGlite concurrency limitation:** tests use the single-process in-memory PGlite instance (one connection). Race tests verify serialisation order, stale refusals, retry revalidation and no deadlock errors; true multi-session row-lock waits are a deployment-check item against Postgres. The global lock order is enforced by construction and verified by inspection.
- `src/foundation/jobs/runner.ts` gained an optional `kind` filter on `RunnerOptions` (default unchanged) so the U4 worker claims only `content_render` jobs. `src/app/api/tick/route.ts` drains up to 5 queued render jobs per tick even when tick fails/throws and returns `contentRenderJobs` count.
- `src/foundation/project/repo.ts` `setLifecycle` accepts an optional `onTransition` callback executed inside the lifecycle transaction; the lifecycle route passes `applyLifecycleHooksInTransaction` so pause/resume holds and invalidation commit or roll back atomically with the state change. U1 behavior and tests remain green.
- `src/shared/logger.ts` received a one-line regex boundary fix so safe keys like `passed` and `authorizationId` are logged (not treated as secrets); secret masking still covers password/token/secret/key variants.
- `contentRepo.ts` exports retry helpers used by approvalGate and `requeueRenderJob`; `reviewDesk.ts` has a non-content `submitReviewItem` seam for listing/plan/niche/refund/quality items from later units.
- `approval_immutable_guard` trigger is in migration 0009 (the plan named the partial unique active index; the trigger protects immutable approval identity/version/hash fields).
- DM hash uses the C10 literal `JSON.stringify({to, text})` order (not sorted keys) with updated vector and cross-unit test; refund uses C9 formula.
- Step 10 README note is the U4 section added to root README.md (no separate src/foundation/content/README).

## 4. Tests written but not executed in this stage

None. All 153 U4 tests were run and passed; `npm run typecheck` and `npx eslint` on new/modified files are clean. Full coverage floor and production build are verified by the unit checkpoint command (`npm run typecheck && npm run lint && npm run test:coverage && npm run build`) at Build and Test.
