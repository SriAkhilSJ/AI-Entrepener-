# Code Generation Plan — u5-instagram

## Summary

- Builds: the U5 Instagram unit — the only Instagram caller and the owner of `InsightSnapshot`. It connects/reconnects through U1's connection record, publishes approved/hash-bound content idempotently via C10 `InstagramClient`, verifies and dedupes C12 webhooks, stores comments/mentions, pulls native insights without merging click sources, and replies to DMs only inside the 24-hour window from an approved `dm_reply` with a consumed single-use Authorization. Includes the U5 schema/migration, post-call idempotency/reconciliation, bounded retries and state machines, C7 `MetricsPort` facts, owner routes, webhook route and tick drain.
- Touches: `drizzle/0010_u5_instagram.sql`, `src/foundation/db/u5-schema.ts`, `src/foundation/db/schema.ts`, `src/db/schema.ts`, `src/foundation/instagram/{client,connection,publication,webhook,insights,comments,dm,repo,runtime}.ts`, `src/app/api/instagram/*`, `src/app/api/webhooks/instagram/route.ts`, `src/app/api/instagram/tick/route.ts`, `src/app/api/tick/route.ts` (U5 drain slice), `tests/instagram/`, `tests/api/u5-instagram.test.ts`, `tests/api/u5-webhook.test.ts`, `tests/api/u5-tick.test.ts`, `tests/setup.ts`, `README.md`.
- Tests: Standard strategy, five to eight tests per component plus integration/route/security/NFR coverage; about 70–90 tests. No live Instagram/Meta/provider call: `InstagramClient` stub seam and test app secret. 80% line coverage floor.
- **No screens, approvals, sales, charges, rendering or plan changes.** U5 only consumes U4 `ContentItem`/ReviewItem/Approval/Authorization, U1 connection/Vault, U2 job runner/MediaStore/MetricsPort; it never creates a ReviewItem/Approval and never writes another unit's tables. Production v1 is pinned to Render free web service with a free keep-alive ping; no paid service.

## Traceability to stories and criteria

| Story / criterion | Plan steps |
|---|---|
| US8.1 AC8.1.1 publish result recorded, failure visible, retry-safe | Steps 4, 7, 8, 10 |
| US8.1 AC8.1.2 retry idempotent, no duplicate | Steps 4, 7, 10 |
| US8.1 AC8.1.3 token expiry blocks publishing, banner, reconnect restores | Steps 3, 4, 8, 10 |
| US8.1 AC8.1.4 insights account/media separate, click sources separate | Steps 6, 7, 10 |
| US9.1 AC9.1.1 permitted reply uses approved link, respects 24-hour window | Steps 3, 7, 8, 10 |
| US9.1 AC9.1.2 conversation outcome recorded for learning | Steps 7, 8, 10 |
| FR6.1–6.5, FR7.8, FR11.2/11.3 | Steps 1–10; rules BR5.1–BR5.14 |

## Step 1 — Data model and database behavior

- [x] `drizzle/0010_u5_instagram.sql` creates the six U5 tables and exact indexes from `infrastructure-design/infrastructure-specification.md`:
  - `publication`: `publication_id` uuid PK, `project_id` FK not null, `operation_ref` text not null (unique per project), `review_item_id` uuid not null, `version` int not null check >= 1, `content_hash` text not null, `kind` enum `image|carousel|reel`, `payload` jsonb not null, `operation_marker` text not null (local correlation id only, never sent to provider), `state` enum `Pending|Publishing|Reconciling|RateLimited|ManualReview|Published|Failed|BlockedReconnect`, `attempt` int not null check 1..3, `platform_post_id` text null, `permalink` text null, `failure_code` text null, `failure_reason` text null, `next_attempt_at` timestamptz null, `created_at`/`updated_at` timestamptz not null, `published_at` timestamptz null. CHECK: Published requires platform_post_id/permalink/published_at; Failed requires non-blank failure_code/failure_reason; BlockedReconnect requires failure_code `TOKEN_REVOKED`; RateLimited requires next_attempt_at and failure_code `RATE_LIMITED`; ManualReview requires non-blank failure_code/failure_reason (`OUTCOME_UNKNOWN` or `RECONCILIATION_AMBIGUOUS`) and is owner-visible. `review_item_id` + `version` + `content_hash` bind the Publication to one approved content version; an existing Publication/operationRef is reused only when all three match. ManualReview resolution is one atomic state-conditional claim (row lock/`UPDATE ... WHERE state='ManualReview' AND attempt<3`) so one owner request transitions to Publishing, increments attempt once, and enqueues one job while duplicates are refused with no authorization consumption/no job/no call.
  - `insight_snapshot`: `snapshot_id` uuid PK, `project_id` FK, `level` enum `account|media`, `publication_id` uuid null, `provider_object_id` text null, `source` enum `instagram_native_insight|instagram_story_link_click`, `metrics` jsonb not null, `window_start`/`window_end` timestamptz not null, `fetched_at` timestamptz not null, `dedupe_key` text not null unique. CHECK: account level has publication_id null; media level requires publication_id; metrics values are non-negative integers and only known keys (schema/repo validation).
  - `comment`: `comment_id` uuid PK, `project_id` FK, `provider_comment_id` text not null (unique per project), `provider_media_id` text null, `publication_id` uuid null, `author_ref` text not null, `text` text not null, `kind` enum `comment|mention`, `posted_at`/`received_at` timestamptz not null, `state` enum `New|Reviewed|Replied|Ignored`.
  - `conversation`: `conversation_id` uuid PK, `project_id` FK, `participant_ref` text not null (unique per project), `state` enum `Open|WindowExpired|Closed`, `last_inbound_at`/`window_expires_at` timestamptz not null, `qualified` boolean not null default false, `outcome` enum `None|Qualified|NotQualified|LinkShared|Purchased|Declined` not null default None, `outcome_note` text null, `created_at`/`updated_at` timestamptz not null. CHECK: `window_expires_at = last_inbound_at + interval '24 hours'`.
  - `dm_message`: `message_id` uuid PK, `project_id` FK, `conversation_id` uuid FK not null, `direction` enum `inbound|outbound`, `provider_message_id` text **null** (unique per project; nullable because it is unknown at outbound intent time; unique allows multiple nulls), `text` text not null, `operation_ref` text null (unique per project), `operation_marker` text null, `review_item_id` uuid null, `content_hash` text null, `state` enum `Received|Pending|Reconciling|RateLimited|ManualReview|Sent|Failed|BlockedReconnect`, `attempt` int null check 1..3, `failure_code` text null, `failure_reason` text null, `next_attempt_at` timestamptz null, `created_at` timestamptz not null, `sent_at` timestamptz null. CHECK: inbound `Received` requires provider_message_id non-null; outbound Pending requires operation_ref/operation_marker/attempt 1 and allows provider_message_id null; outbound RateLimited/Reconciling/ManualReview and Failed/BlockedReconnect without a provider id allow provider_message_id null; outbound Sent requires provider_message_id non-null and sent_at; Failed requires non-blank failure_code/failure_reason; BlockedReconnect requires `TOKEN_REVOKED`; RateLimited requires next_attempt_at and `RATE_LIMITED`; ManualReview requires non-blank failure_code/failure_reason (`OUTCOME_UNKNOWN` or `RECONCILIATION_AMBIGUOUS`) and is owner-visible. ManualReview resolution atomically transitions `ManualReview -> Pending` under a state-conditional row claim, increments attempt once and enqueues one job.
  - `webhook_event`: `event_id` uuid PK, `project_id` FK not null, `provider_event_id` text not null (unique per project), `field` enum `comments|messages|mentions`, `received_at` timestamptz not null, `processed_at` timestamptz null.
  - Indexes exactly: `publication(project_id, state, updated_at desc)`, unique `publication(project_id, operation_ref)`, `publication(project_id, review_item_id, version, content_hash)`, unique partial `publication(project_id, platform_post_id) WHERE platform_post_id IS NOT NULL` (one provider post id claimed by at most one Publication per project; duplicate assignment refused), `insight_snapshot(project_id, level, fetched_at desc)`, unique `insight_snapshot(dedupe_key)`, `comment(project_id, received_at desc)`, unique `comment(project_id, provider_comment_id)`, unique `conversation(project_id, participant_ref)`, unique `dm_message(project_id, provider_message_id)`, unique `dm_message(project_id, operation_ref)`, `dm_message(project_id, conversation_id, created_at desc)`, `dm_message(project_id, state, updated_at desc)`, unique `webhook_event(project_id, provider_event_id)`.
- [x] `src/foundation/db/u5-schema.ts` Drizzle definitions matching the migration; wire into `src/foundation/db/schema.ts` and `src/db/schema.ts`; `tests/setup.ts` `clearInstagramTables(db)` truncates the six tables in FK-safe order and is called by `freshDb`; `tests/instagram/helpers.ts` seeds owner/2 projects, connection, approved U4 review item/approval/authorization, and stub client.
- [x] Source elements: every field above is asked for by `functional-design/entities.md` and BR5.1–BR5.14; indexes/keys by `nfr-design/performance-design.md` and `infrastructure-design/infrastructure-specification.md`.

## Step 2 — Test runner readiness

- [x] Verify Vitest/PGlite runner and record the exact command: `npx vitest run tests/instagram tests/api/u5-instagram.test.ts tests/api/u5-webhook.test.ts tests/api/u5-tick.test.ts`.

## Step 3 — Data model tests

- [x] `tests/instagram/schema.test.ts`: all six tables/columns/enums/checks/indexes/unique keys; state-specific constraints; conversation 24h CHECK; insight level/publication rule; U5 tables absent from other units' names; clear helper leaves no rows.
- [x] `tests/instagram/repo.test.ts` (repository layer starts here; Step 4/5): project-scoped reads/writes; another project's row NotFound; unique operationRef/dedupe/provider ids enforced.

## Step 4 — Repository and connection guard

- [x] `src/foundation/instagram/repo.ts`: project-scoped repository for Publication, InsightSnapshot, Comment, Conversation, DmMessage, WebhookEvent; `scope(projectId)` on every function; keyset pagination max 50; safe metadata only; audit append in same transaction.
- [x] `src/foundation/instagram/connection.ts`: reads U1 `InstagramConnection` via repository; `Connected` required for calls; token through `Secret.get(projectId, "instagram_token")` only inside adapter; connect/reconnect refuses `ACCOUNT_ALREADY_BOUND` (uniqueness via U1 providerAccountId); exposes banner state (`Disconnected|Connected|Revoked|Error`), no token.
- [x] `tests/instagram/connection.test.ts`: connected required; disconnected/revoked/error refuse publish/DM/insight; reconnect returns Connected; ACCOUNT_ALREADY_BOUND; no token in result/log; another project connection NotFound.

## Step 5 — Repository and connection tests

- [x] `tests/instagram/repo.test.ts` extended: keyset pagination/ordering; unique constraints; no cross-project leaks; WebhookEvent dedupe lookup.

## Step 6 — Business logic: client, publication, webhook, insights, comments, DM

- [x] `src/foundation/instagram/client.ts`: C10 `InstagramClient` interface and production adapter over built-in fetch with 30 s `AbortController`; operations `publish(projectId, content, auth, operationRef)`, `fetchInsights(projectId, since)`, `fetchComments(projectId, since)`, `sendDm(projectId, to, text, auth, operationRef)`, plus explicit reconciliation operations (no custom metadata assumption): `listRecentMedia(projectId, since, until, after?)` calls provider recent media (`GET /{ig-user-id}/media` with fields `id,caption,media_type,media_product_type,permalink,timestamp`, max 50 per page cursor traversal over 10-minute window, 30 s timeout) returning `{items: [{providerMediaId, caption, mediaType, mediaProductType, permalink, timestamp}], nextCursor, complete}` — documented Meta limitation: listing does not guarantee immediate/consistent visibility of a newly accepted post, so complete clean absence is not proof of non-publication; `listRecentMessages(projectId, conversationRef, since, until, after?)` calls provider conversation messages (`GET /{conversation-ref}/messages` with fields `id,created_time,from,to,message`, page limit max 20 because Meta Instagram Messaging exposes only the 20 most recent messages in a conversation, 10-minute window, 30 s timeout) returning `{items: [{providerMessageId, conversationRef, fromRef, toRef, text, createdAt}], nextCursor, complete}` where `complete` is false when the window cannot be fully observed within the 20-message visibility limit. Both catch provider errors/incomplete/visibility-limited listings as `RECONCILIATION_UNAVAILABLE`; `complete` is true only when returned pages traverse the window (not proof of non-acceptance); provider-returned fields only, never arbitrary metadata or caption/message modification. Stub implements same shapes; typed failures `RATE_LIMITED` with retryAfterSeconds, `TOKEN_REVOKED`, timeout/5xx; no logging of payload/token; deterministic local `operationMarker` helpers.
- [x] `src/foundation/instagram/publication.ts`: `startPublication` loads U4 ReviewItem/current ContentItem, verifies exact version/hash, recomputes C10 hash via `contracts/v1` (`single_image -> image`), requests Authorization via U4 `approvalGate.authorize` (action publish, subjectId ContentItem), inserts Pending Publication with `version`, contentHash, operationRef, local operationMarker and attempt 1 (reusing existing row only for identical projectId + reviewItemId + version + contentHash; a different version creates a new intent and can never reuse/publish under the old Publication), enqueues U2 `instagram_publish`; `runNextPublishJob` claims job, consumes fresh single-use Authorization via `consumeAuthorization` on Pending->Publishing/retry call edge, calls client, records Published or Reconciling/RateLimited/ManualReview/Failed/BlockedReconnect. On timeout/network failure/5xx/unknown it never automatically resends; reconciliation calls `listRecentMedia` and matches provider-returned exact approved caption + expected generated media type/product type + timestamp window + unclaimed provider media id: exactly one unclaimed match -> Published with existing ids without resend; failed/incomplete listing stays Reconciling `RECONCILIATION_UNAVAILABLE` no resend (only read-only reconciliation may retry); multiple/claimed match enters ManualReview `RECONCILIATION_AMBIGUOUS` no resend; complete clean no match after window enters ManualReview `OUTCOME_UNKNOWN` no automatic resend because absence is not proof. ManualReview exposes owner recovery instructions and resolution functions: owner confirms existing post with provider id/permalink -> Published (no call; unique partial platform_post_id claim prevents assigning same provider post to another Publication; conflict refused); or explicit owner new attempt -> atomic state-conditional claim on the row (row lock/conditional UPDATE `WHERE state='ManualReview' AND attempt<3`) so one concurrent request wins, transitions to Publishing, increments attempt once and enqueues exactly one job; duplicates see non-ManualReview and are refused with no authorization consumption, no job and no call; winner's worker consumes fresh single-use Authorization on call edge before publish, failure after claim sets Failed without resend; never tick/auto. Attempts max 3; rate limit nextAttemptAt; fresh authorization per retry; no duplicate; audit/log. `operationMarker` is local correlation id only and never alters caption/firstComment/media/hash.
- [x] `src/foundation/instagram/webhook.ts`: raw-body HMAC-SHA256 verification with app secret and timingSafeEqual; project resolution by `entry[].id` via U1 InstagramConnection unique providerAccountId; portfolio-level audit on 401 signature failure and 404 unknown account (projectId null, actor system, action `instagram.webhook_refused`, subjectKind `webhook_security`, safe subjectId/details); deterministic event key `providerEventId = sha256("ig-webhook:v1:" + projectId + ":" + entry[].id + ":" + field + ":" + value.id + ":" + normalized verb/action when present + ":" + entry[].time + ":" + canonicalStringify(value))` identifying event delivery/content (not merely underlying object id); dedupe insert with `ON CONFLICT DO NOTHING` -> duplicate 200; atomic WebhookEvent + Comment/DmMessage/Insight; permitted fields only; comment state New, plain text; no auto-reply.
- [x] `src/foundation/instagram/insights.ts`: fetch/persist chunked <=500 rows per transaction; `dedupeKey` exact formula from reliability design; level/source rules; missing metric absent; C7 `MetricsPort.recordFact` per metric with exact factId/payload; job `instagram_insights`; owner pull enqueues job and returns accepted (no network in request path).
- [x] `src/foundation/instagram/dm.ts`: inbound upsert conversation/window/24h/reopen; send requires approved `dm_reply` and Authorization action reply subjectId conversationId, DM hash literal `{to,text}` order, Open window; Pending intent with provider_message_id NULL, operationRef/local marker/attempt 1; job `instagram_dm`; client call; timeout/network failure/5xx/unknown never auto-resends; reconcile via `listRecentMessages` (max 20 page because Meta Instagram Messaging exposes only the 20 most recent messages per conversation; complete false when window exceeds visibility limit; absence is not proof) exact approved text + conversation/participant + timestamp window + unclaimed provider message id: unique unclaimed match -> Sent without resend; failed/incomplete/visibility-limited stays Reconciling `RECONCILIATION_UNAVAILABLE` no resend; multiple/claimed -> ManualReview `RECONCILIATION_AMBIGUOUS` no resend; complete clean no match -> ManualReview `OUTCOME_UNKNOWN` no automatic resend with owner instructions; owner resolution confirms existing message id -> Sent with provider_message_id set (no call) or explicit new attempt via atomic state-conditional ManualReview -> Pending claim (only one concurrent request wins, increments attempt once, enqueues one job; duplicates refused with no authorization consumption/no job/no call) and fresh authorization consumed on winner's worker call edge before sendDm; provider_message_id remains nullable until Sent; failure after claim sets Failed without resend; Sent/Failed/RateLimited/BlockedReconnect; crash/lease recovery reconciliation; outcome facts; no free-text/log PII.
- [x] `tests/instagram/client.test.ts`: stub/contract shape including `listRecentMedia` (max 50/page, complete not proof) and `listRecentMessages` (max 20/page, visibility-limited complete=false); timeout abort; rate limit/TOKEN_REVOKED mapping; `RECONCILIATION_UNAVAILABLE` on provider error/incomplete/visibility-limited listing; no live call.
- [x] `tests/instagram/publication.test.ts`: hash mismatch APPROVAL_STALE; version binding: a Publication created for version 1 cannot be reused/published for version 2 (new intent/new operationRef only; old row remains bound to v1); no auth/expired/reused/paused refuse; queue job; success records Published; idempotent replay; reconciliation unique unclaimed match by provider fields (no metadata assumption) -> Published; complete clean zero match after window -> ManualReview `OUTCOME_UNKNOWN` and **no automatic resend**; failed/incomplete listing -> Reconciling `RECONCILIATION_UNAVAILABLE` with no resend; multiple/claimed match -> ManualReview `RECONCILIATION_AMBIGUOUS` no resend; ManualReview exposes recovery instructions and owner resolution (confirm existing provider id -> Published no call and duplicate platform_post_id claim refused; explicit new attempt is an atomic state-conditional ManualReview -> Publishing claim with two concurrent requests allowing exactly one winner/job/authorization consumption and one Instagram call; never automatic); rate limit schedules; attempt cap; fresh auth per retry; local marker never alters caption/firstComment/hash; cross-project isolation.
- [x] `tests/instagram/webhook.test.ts`: signature 401 audit no rows; unknown account 404 audit no rows; duplicate concurrent insert yields 200/no duplicate; same provider object with two distinct later events (different verb/payload/time) gets two event keys and both are processed; comment/mention ingestion unique; message ingestion; malformed/permitted-field rules.
- [x] `tests/instagram/insights.test.ts`: native/story separation; account vs media; dedupeKey idempotent repeated pull; chunk <=500; missing-value absent; C7 fact shape/idempotency; own /go not written by U5.
- [x] `tests/instagram/dm.test.ts`: 24h window; reopen expired/closed; approved reply only; DM hash literal order; authorization subjectId conversationId; provider_message_id nullable on outbound Pending/RateLimited/Reconciling/ManualReview/Failed/BlockedReconnect, required on inbound Received and outbound Sent; duplicate inbound/outbound; reconciliation via listRecentMessages provider fields (unique unclaimed match Sent; failed/incomplete/20-message-visibility-limited -> Reconciling RECONCILIATION_UNAVAILABLE no resend; multiple/claimed -> ManualReview RECONCILIATION_AMBIGUOUS no resend; complete clean zero match -> ManualReview OUTCOME_UNKNOWN no automatic resend; owner resolution confirm existing id -> Sent no call or explicit new attempt with atomic ManualReview->Pending claim and concurrent duplicate requests allowing exactly one job/authorization consumption/call; winner worker failure sets Failed no resend); fresh auth/attempt cap; crash/lease recovery; outcome facts no PII; cross-project.

## Step 7 — Business logic tests

- [x] Run and pass Step 6 tests; `npm run typecheck` and `npx eslint` clean on new/modified files.

## Step 8 — API/endpoint layer

- [x] `src/foundation/instagram/runtime.ts`: dependency seam (client, clock, job runner, MetricsPort, logger) with test configure/reset.
- [x] `src/app/api/instagram/route.ts` (or split `publications`/`dm`/`insights`): owner `guard(request,{write:true})` + project ownership + strict Zod; POST publish/retry/DM send/close conversation/insight pull plus owner resolution of ManualReview (`mark_published` with platformPostId/permalink, `mark_sent` with providerMessageId, `new_attempt` explicit owner action); GET publications/DM/comments/connection banner including ManualReview state/failureCode and owner-visible recovery instructions; another owner/project 404; no session 401; unknown fields 400; no token/text in response beyond owner-visible approved content; ManualReview never resolved by background tick.
- [x] `src/app/api/webhooks/instagram/route.ts`: C12 signature, 401/404/200/duplicate, no auth cookie, no domain write on refusal, raw body only.
- [x] `src/app/api/instagram/tick/route.ts`: tick-token guarded drain of U5 jobs with budget (10 jobs/15 s claim cutoff, 30 s in-flight cap); `src/app/api/tick/route.ts` gains U5 reserved slice before U4 drain as designed; test tick token and batch bound.
- [x] `tests/api/u5-instagram.test.ts`: no session/CSRF/unknown fields; publish -> job -> Published; DM -> job -> Sent; insight pull enqueues job; retry/close; ManualReview owner view carries recovery instructions, owner confirm-existing resolves Published/Sent without call and refuses reusing an already-claimed platformPostId; two concurrent explicit new-attempt requests allow exactly one winner/one job/one authorization consumption/one Instagram call; never triggered by tick; cross-project/owner isolation; no secret/PII in response.
- [x] `tests/api/u5-webhook.test.ts`: 401 invalid signature; 404 unknown account; duplicate 200; accepted comment/message path; no cookie needed.
- [x] `tests/api/u5-tick.test.ts`: tick token required; drains U5 jobs at most bound; U5 slice runs before U4 drain; error path leaves jobs queued for next tick.

## Step 9 — API/endpoint tests

- [x] Run and pass Step 8 tests; typecheck/eslint clean.

## Step 10 — NFR verification

- [x] `tests/instagram/nfr-verification.test.ts`: NFR23 timing with stubs; NFR24 volume/pagination/10,000 insight/chunk 500; NFR25 security (tenancy, HMAC timing-safe/401/404, event-key dedupe, version binding, authorization tuple, no secret/PII, DM window/approved link, module-graph only Instagram caller); NFR26 idempotency/retry/attempt/reconnect/webhook atomic/same-object distinct events/insight separation/DM reopen/crash recovery/reconciliation unavailable-ambiguous/ManualReview no-auto-resend and Meta 20-message visibility limit/no absence-as-proof; NFR27 log-shape/C7 fact/refusal/audit; NFR28 stub seam/no live call/free-tier structural checks; C10 hash cross-unit vector; C7 contract-shape test.

## Step 11 — Configuration, docs, traceability, source manifest

- [x] Add U5 migration to CI/deploy; no new paid dependency; README U5 section; `code-summary.md`; `source-manifest.json` listing every application-source path created/modified/deleted; `traceability.json` with `--write-upstream`, every AC8.1.1–AC9.1.2 mapped to source/test.
- [x] Confirm `npm run typecheck && npm run lint && npm run test:coverage && npm run build` when unit checkpoint runs; not run here (Build and Test/checkpoint owns it).

## Deliberately left out

U8 screens (connection banner, Approvals, Content studio, DM view); U4 content generation/rendering/approval; U6 sale/checkout/refund/privacy; U7 learning analysis; U9 CI/deploy/observability packaging. U5 never approves, sells, charges or renders; it is the only Instagram caller and owns InsightSnapshot.

## Assumptions

- None. Every table/field/index and state is named by `functional-design/entities.md`, `rules.md`, `nfr-design/*` or `infrastructure-design/infrastructure-specification.md`; no extra schema element is introduced.

## Definition of done

- [x] `npx vitest run tests/instagram tests/api/u5-instagram.test.ts tests/api/u5-webhook.test.ts tests/api/u5-tick.test.ts` green on PGlite
- [x] `npm run typecheck` and `npx eslint` clean on new/modified files
- [x] C10 publish hash recomputed via shared `contracts/v1` with `single_image -> image`; DM hash literal `{to,text}` to-then-text order; mismatch `APPROVAL_STALE`; Publication.version/contentHash bound and not reusable across versions
- [x] reconciliation uses explicit C10 `listRecentMedia`/`listRecentMessages` provider fields only (no custom metadata assumption; media listing not guaranteed immediately/consistently visible; Meta Instagram Messaging exposes only 20 most recent messages per conversation, page limit 20, complete=false when visibility-limited); unique unclaimed match Published/Sent; failed/incomplete/visibility-limited listing stays Reconciling RECONCILIATION_UNAVAILABLE no resend; ambiguous/claimed match enters ManualReview RECONCILIATION_AMBIGUOUS no resend; complete clean zero match enters ManualReview OUTCOME_UNKNOWN no automatic resend (absence is not proof); ManualReview is owner-visible with recovery instructions and owner confirm/new-attempt resolution only
- [x] every publish/sendDm call consumes a fresh single-use Authorization via U4 `approvalGate` `authorize`/`consumeAuthorization`; retries never bypass; attempt max 3; no duplicate post/message
- [x] webhook 401/404 audited with no domain row; atomic duplicate 200 via deterministic event key identifying delivery/content; same-object distinct later events accepted; project resolution before write
- [x] InsightSnapshot source/level separation, dedupeKey, C7 facts; U7 never reads table directly
- [x] DM only Open 24h window, approved reply/link; outcome recorded; no PII in logs/facts
- [x] project isolation on every read/write; no token/PII in logs/errors/audit/response
- [x] no live Instagram/Meta call in tests; stubs only; 80% coverage floor preserved

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "brownfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands.\n- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam."
    }
  ],
  "obligations": {
    "strategy": "standard",
    "strategy_volume": [
      "Five to eight tests per component.",
      "Unit tests plus integration tests for key boundaries.",
      "Add E2E, performance, or security tests when requirements demand them."
    ],
    "scope_floor": [
      "Meet an 80% line-coverage floor.",
      "Run the selected tests in CI before merge."
    ],
    "combination_rule": "Apply every selected-strategy obligation and every scope-floor obligation; neither replaces the other, and a targeted scope regression may add the narrowest necessary test type beyond the strategy default."
  },
  "plan_profile": {
    "methodology": "test-after",
    "runner_step": "Verify the existing test runner/configuration and record the exact unit-scoped command.",
    "runner_ready_before_first_test": true,
    "testable_layers": [
      "Data model / database behavior",
      "Repository / data access",
      "Business logic",
      "API / endpoint",
      "Frontend behavior"
    ],
    "steps": [
      "Project structure and production configuration skeleton.",
      "Verify the existing test runner/configuration and record the exact unit-scoped command.",
      "Data model / database behavior - implement.",
      "Data model / database behavior - write and run its tests after implementation.",
      "Repository / data access - implement.",
      "Repository / data access - write and run its tests after implementation.",
      "Business logic - implement.",
      "Business logic - write and run its tests after implementation.",
      "API / endpoint - implement.",
      "API / endpoint - write and run its tests after implementation.",
      "Frontend behavior - implement.",
      "Frontend behavior - write and run its tests after implementation.",
      "Environment/build configuration.",
      "Documentation and traceability."
    ]
  },
  "input_sha256": "sha256:c3562b9501a0ec83d0f01f726c8042b49ee27c47d4334c88fa02ea1be028b99d",
  "contract_sha256": "sha256:419b2b9517eb0590962e075ba7f5ff5dc70de099f4c34f5615d4724d84efb709"
}
```
