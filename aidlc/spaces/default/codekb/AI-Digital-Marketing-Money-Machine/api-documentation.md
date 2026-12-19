# API Documentation — AI Founder

All HTTP surface is Next.js App Router route handlers under `src/app/api/**`
plus `src/app/go/[token]/route.ts`. All JSON responses use
`cache-control: no-store`; success is `{ ok: true, ... }` and failure is
`{ ok: false, error: { code, message, retryable } }` (legacy helpers in
`src/foundation/auth/request.ts`; console BFF uses `jsonOk`/`jsonError` in
`src/app/api/console/shared.ts` with the same shape and optional `field`).
Error messages are plain sentences; codes are closed per unit.

Counts: **78 route files, 99 method handlers** (22 console BFF routes, 15 U6
owner routes, 9 U7 owner routes, etc.).

## Authentication and cross-cutting controls

| Control | Mechanism | Applies to |
|---|---|---|
| Legacy owner session | `ai_founder_session` cookie = HMAC-SHA256 seal over session id; legacy `session` row expiry; `requireOwner` mints legacy `OwnerSession` | Legacy owner routes (`/api/queue`, `/api/settings`, `/api/run`, `/api/connection`, `/api/plan-change`, `/api/deliver`, `/api/export`) |
| u1 owner session | Same cookie name/helpers; `owner_session` row (30-day sliding, revoked/expired refused); `ownerFromRequest`/`guard()` mints u1 `OwnerSession` | `/api/projects*`, `/api/jobs`, `/api/brain`, `/api/content`, `/api/review`, `/api/instagram`, `/api/commerce/*`, `/api/learning/*`, `/api/console/*` |
| Same-origin | `Origin` header === `APP_ORIGIN` on POST/PUT/PATCH/DELETE; enforced in edge middleware and again inside route guards (`assertSameOrigin`) | All write routes except tick-token and signed-webhook routes; `/api/console/*` defers to BFF guard |
| Tick token | `X-Tick-Token` constant-time equals `TICK_SECRET` | `POST /api/tick`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` |
| Provider webhook signature | Raw-body HMAC-SHA256: `x-razorpay-signature` (legacy `/api/webhook/*` and new `/api/webhooks/payment`) or `X-Hub-Signature-256` (`/api/webhooks/instagram`); body size cap | Signed webhook routes only |
| Rate limit | Postgres `rate_limit` bucket per client address (`checkRateLimit`; non-atomic read-then-write) | Sign-in 5/min, connection 5/min, manual run 1/min, checkout 6/min, download 6/min, `/go` 6/min, legacy webhooks 60/min |
| Public by design | No session: `/api/health`, `/api/ready`, `/api/auth`, `/api/checkout`, `/api/buy/[token]/checkout`, `/api/download/[token]`, `/api/commerce/delivery/[deliveryId]`, `/go/[token]`, signed webhooks, tick-token routes |
| Edge middleware | `src/middleware.ts`: cookie signature check for `/api/projects*` and protected pages (`/queue`, `/activity`, `/settings`, `/setup`, `/weekly`, `/sales`, `/console` → redirect `/signin`, with `?next=` for `/console`); write origin check except `PUBLIC_API` + `/api/console/*` | Note: `PUBLIC_API` uses `/api/webhook` and `/api/tick` prefixes and does **not** cover `/api/webhooks/*` or `/api/{instagram,commerce,learning}/tick` — see `code-quality-assessment.md` |
| Project ownership | `requireOwnedProject(db, ownerId, rawProjectId)` + `scope(projectId)`; foreign project/record = `NOT_FOUND`; missing/invalid id = `MISSING_PROJECT_SCOPE`/`INVALID_INPUT` | Every project-scoped newer route |
| Body validation | Strict zod (`safeParse`, `.strict()` prevents unknown fields); invalid body → `400 INVALID_INPUT` before any write | Owner write routes |

Common status mapping (`src/app/api/console/shared.ts`): 400 invalid input,
401 unauthenticated/unauthorized, 403 forbidden/origin, 404 not found/project
scope, 409 state/approval/cap/conflict codes, 422 ungrounded answer, 429 rate
limited, 503 DB unavailable/secret missing, 500 internal.

## 1. Health, readiness and tick routes

| Method & path | Auth | Request | Success response | Notes |
|---|---|---|---|---|
| `GET /api/health` | Public | none | `200 { app:'ok', db:'ok'\|'fail', lastTickAt, version }`; `503` with same shape when DB fails | 10 s hard timeout (`healthTimeoutMs`); frozen shape tested |
| `GET /api/ready` | Public | none | `200/503 { status:'ok'\|'degraded', checks:{ database, storage, queue } }` | `evaluateReadiness` parallel checks with 10 s timeout each; closed log `ops.ready_failed`; test seam `__setReadyChecksForTest` |
| `POST /api/tick` | `X-Tick-Token` | no body | `200 { ok:true, ...TickReport, contentRenderJobs, instagramJobs, commerceJobs }` | Runs legacy clock (`heartbeat/sweeps/run/publish/read`, registers legacy handlers), then U5 drain (max 10/15 s), U4 render worker (up to 5), U6 slice (≤10 s); production requires `TOKEN_ENCRYPTION_KEY` |
| `POST /api/instagram/tick` | `X-Tick-Token` | no body | `200` drain summary | Isolated U5 job drain; never touches ManualReview rows; `maxDuration=60`-style route (see file) |
| `POST /api/commerce/tick` | `X-Tick-Token` | no body | `200 { ok:true, commerceJobs, ... }` | Dedicated 45 s U6 drain: checkout expiry, stale refunds, refund reconcile, fact outbox, retention; `maxDuration = 60` |
| `POST /api/learning/tick` | `X-Tick-Token` | no body | `200` bounded weekly-analysis summary | Bad/missing token logs closed event, appends portfolio U1 audit row, returns `401 TICK_UNAUTHORIZED` |

## 2. Auth, sign-in and legacy owner routes

| Method & path | Auth | Request (schema) | Success / failures | Notes |
|---|---|---|---|---|
| `POST /api/auth` | Public + same-origin | `{action:'signin', email, password}` or `{action:'signout'}` (`authActionSchema`) | `200 {ok:true}` + session cookie; `401 UNAUTHENTICATED` fixed sentence; `429 RATE_LIMITED` | Rate limited 5/min before password check; argon2id verify; legacy session row + cookie |
| `POST /api/queue` | Legacy owner + same-origin | `queueActionSchema` discriminated: `approve {queueItemId, scheduledFor}`, `edit {queueItemId, body}`, `reject {queueItemId, reason}`, `reapprove {queueItemId, scheduledFor}`, `resolveUnknown {queueItemId, posted, scheduledFor?}` | `200 {ok:true, changed}` (+`manufactureFired` on reapprove) | Writes decision + transition; `resolveUnknown` may close publication |
| `GET /api/settings` | Legacy owner | none | `200 {ok:true, settings:{niche, nicheChangedAt, modelBaseUrl, modelName, keyRef, dailyTokenCap, paused, pausedBy, pausedReason}}` | No secret values; catches read error |
| `POST /api/settings` | Legacy owner + same-origin | `settingsActionSchema`: `setNiche {niche}`, `setDailyTokenCap {dailyTokenCap≥1000}`, `pause {reason}`, `resume` | `200 {ok:true, changed}` / `{ok, paused}` | `resume` owner-only and resets stop-loss counter |
| `POST /api/run` | Legacy owner + same-origin | no body | `200 {ok:true, started, runId, state, note, queued, tokensUsed}`; `429` second press in minute | One run/minute consumed only when a run starts; single-flight; same `runOnce` as scheduled run |
| `GET /api/connection` | Legacy owner | none | `200 {ok:true, connection:{state, word, sentence, accountRef, displayName, tokenExpiresAt, newestCheck}, history}` | Never returns token |
| `POST /api/connection` | Legacy owner + same-origin + 5/min | `{token: string}` | `200 {ok:true, ...}`; failures from verify/store | Verifies token with one Graph read call; stores AES-256-GCM encrypted |
| `DELETE /api/connection` | Legacy owner + same-origin + 5/min | none | `200 {ok:true}` | Destroys token/expiry; leaves history |
| `POST /api/plan-change` | Legacy owner + same-origin | `planChangeActionSchema`: `{action:'revert', planChangeId?}`, `{action:'changeNiche', niche}`, `{action:'stop', reason}` | `200` | `revert` enqueues plan-change queue item; `changeNiche` saves niche + lifts pause; `stop` records reason, stays paused |
| `POST /api/deliver` | Legacy owner + same-origin | `{saleId: uuid}` | `200` | Marks PAID-NOT-DELIVERED delivered, writes delivery fact |
| `POST /api/checkout` | Public + same-origin + 6/min | `{token: string}` | `200` with provider checkout URL | Creates no sale; only verified webhook does |
| `GET /api/download/[token]` | Public token | path token | Streams file (counts first byte) or one JSON sentence | Delivery checks; 404/expired/exhausted; stored host only |
| `GET /api/export` | Legacy owner | optional query | `200` JSON download stream `ai-founder-export-YYYY-MM-DD.json` | Per-table field allowlists; generated on demand, never stored; logs counts only |
| `POST /api/webhook/payment` | Public + HMAC (`x-razorpay-signature`, raw body, capped) + 60/min | provider payload | `200` ack; `401/400/413/429` | Legacy shop handler: size cap → HMAC raw body → parse → write; no refund call |
| `POST /api/webhook/refund` | Public + HMAC + 60/min | provider payload | `200` ack / refusals | Records reported refund only; sale leaves weekly total |

## 3. Legacy pages (server-rendered)

`/` dashboard (money, reach, waiting, today, embedded Weekly + Sales, Run now;
**first-paint / mobile budget test**), `/signin` (legacy owner, `?next=` support
for `/console` via `safeSigninNext`), `/setup`, `/queue`, `/activity`, `/weekly`,
`/sales`, `/settings`, `/connection`, `/buy/[token]` (U6 approved preview with
legacy shop fallback), `/download/[token]`, `/go/[token]` GET (public redirect).

## 4. New u1 project/job routes (`guard()` — u1 owner session)

| Method & path | Request | Success / failures | Notes |
|---|---|---|---|
| `GET /api/projects` | none | `200 {ok:true, projects:[...]}` | Owner's own projects only |
| `POST /api/projects` | Project create boundary schema (strict) | `201`/`200` created project | Validates before write; project/settings/Initializing state/audit in one transaction |
| `GET /api/projects/[id]/audit` | query `before`, `beforeId` (both or neither) | `200` keyset page newest first | Owner+project scoped in same statement; no OFFSET |
| `POST /api/projects/[id]/lifecycle` | lifecycle transition body | `200` changed state; `409 ILLEGAL_TRANSITION` | Transition table decides, not the route; refusal recorded |
| `GET /api/projects/[id]/secrets` | none | `200` metadata (kinds, key version, last written) | Values never leave |
| `PUT /api/projects/[id]/secrets` | secret kind value | `200` metadata | Upsert sealed value; never echoes value |
| `DELETE /api/projects/[id]/secrets` | kind ref | `200 {ok:true, removed}` | Owner travels with project id |
| `PATCH /api/projects/[id]/settings` | settings patch | `200` updated project | Business-model change kept in audit history |
| `POST /api/jobs` | strict zod job body | `200`/`201` job id/status | Enqueue validated job; owner+project scoped |
| `GET /api/jobs` | query `projectId`, `jobId` (or `id`) | `200` job status | Foreign project/job = `NOT_FOUND` |
| `POST /api/brain` | body discriminated `action:'research'` or `action:'ask'` | `200` result | Owner+same-origin+project ownership; calls U3 research desk/ask |
| `GET /api/brain` | query `projectId` | `200` latest report + strategy | Project-scoped |
| `POST /api/content` | body discriminated: `create_plan`, `create_item` (format `single_image|carousel|reel`), `render` (`rendererKind?`), `evaluate`, `submit` | `200`/`201` records | Owner guard + strict zod; no public action; audit per mutation |
| `GET /api/content` | query `projectId` | `200` plans/items/jobs/evaluations | Project-scoped |
| `GET /api/review` | query cursor/limit (≤50) | `200 {items, nextCursor}` | Owner's cross-project Waiting/held review items keyset page |
| `POST /api/review` | discriminated `approve`, `reject {reason}`, `edit {patch}` | `200` decision | ReviewDesk locks + version/hash binding; foreign owner = `NotFound` |
| `GET /api/instagram` | query `projectId`, action-specific reads | `200` connection/publications/comments/DMs/insights/manual-review data | Owner-only U5 reads |
| `POST /api/instagram` | discriminated actions: `connect`, `reconnect`, `publish`, `retry_publication` (`path?`), `manual_review_new_attempt`, `confirm_published`, plus comment/DM/insight actions | `200` result | Project-scoped owner-checked; ManualReview explicit resolution; never blind resend |

## 5. New commerce (U6) routes

| Method & path | Auth | Request / query | Success / failures | Notes |
|---|---|---|---|---|
| `GET /api/commerce/offers` | u1 owner | `projectId` + cursor params | `200` offers page (≤50) | Project-scoped |
| `POST /api/commerce/offers` | u1 owner + same-origin | `{projectId, kind: 'affiliate'|'own_product'|'content_deal', ...}` | `200`/`201` offer | Strict zod |
| `GET /api/commerce/listings` | u1 owner | `projectId`, listing id/cursor | `200` listings | |
| `POST /api/commerce/listings` | u1 owner + same-origin | discriminated `create`, `edit`, `submit` | `200` listing/review submission | U6 never approves; submits to U4 ReviewDesk |
| `POST /api/commerce/listings/[listingId]/approval` | u1 owner + same-origin | `{projectId}` | `200` synced approval | Reads/validates existing U4 Approval |
| `GET /api/commerce/affiliate-links` | u1 owner | `projectId` | `200` links | |
| `POST /api/commerce/affiliate-links` | u1 owner + same-origin | link target data | `200` token + `/go/` path | CSPRNG base64url token |
| `GET /api/commerce/commissions` | u1 owner | `projectId` | `200` imports | |
| `POST /api/commerce/commissions` | u1 owner + same-origin | `{projectId, source: 'program_report'|'owner_csv', rows/csv...}` | `200` import summary | ≤500-row chunks, dedupe, estimate no fact, confirmed outbox facts |
| `GET /api/commerce/content-deals` | u1 owner | `projectId` | `200` deals | |
| `POST /api/commerce/content-deals` | u1 owner + same-origin | discriminated `create`, `transition {to: Active|DeliverablesSubmitted|Approved|Paid|Completed|Cancelled}` | `200` deal | Approval/payment rules enforced |
| `GET /api/commerce/refunds` | u1 owner | `projectId` | `200` refunds | |
| `POST /api/commerce/refunds` | u1 owner + same-origin | `{projectId, refundId, ...}` | `200` execution result | Consumes existing U4 console authorization; never mints |
| `POST /api/commerce/refunds/[refundId]/resolve` | u1 owner + same-origin | `{projectId, action: 'check'|'confirm_refund'|'confirm_not_refunded', ...}` | `200` refund state | NotFound never auto-releases |
| `GET /api/commerce/sales` | u1 owner | `projectId` | `200` sales list with state/refundedMinor/net | Read model for console |
| `POST /api/commerce/sales/[saleId]/delivery` | u1 owner + same-origin | `{projectId}` | `200` delivery link/grant | Issues/retrieves private delivery via MediaStore; 60 s timeout → `503 DELIVERY_UNAVAILABLE` |
| `GET /api/commerce/privacy/policies` | u1 owner | `projectId` | `200` policies | |
| `POST /api/commerce/privacy/policies` | u1 owner + same-origin | `{projectId, dataType, action: 'delete'|'anonymize'|'retain_financial'}` | `200` policy | |
| `GET /api/commerce/privacy/requests` | u1 owner | `projectId` | `200` data requests | Export payload never in list/logs |
| `POST /api/commerce/privacy/requests` | u1 owner + same-origin | discriminated `create {kind:'export'|'deletion', format?:'json'|'csv'}`, `process`, `retrieve` | `200` request or owner-only export payload | Export only returned to owner |
| `GET /api/commerce/ops` | u1 owner | `projectId` | `200` bounded counts (no PII) | Checkouts/deliveries/outbox/refunds/audit counts |
| `POST /api/commerce/tick` | tick token | none | `200` drain summary | See section 1 |
| `POST /api/buy/[token]/checkout` | Public + same-origin + 6/min + strict empty JSON body | none | `200 {checkoutUrl, ...}` | Re-reads U4 approved listing; consumes U4 sell authorization; creates Pending Checkout only |
| `GET /api/commerce/delivery/[deliveryId]` | Public + query `t=<token>` + 6/min | none | File stream or closed JSON sentence | Validates state/expiry/count/token; atomic counter |
| `POST /api/webhooks/payment` | Public + `x-razorpay-signature` raw-body HMAC + 256 KB cap | provider payload | `200` ack; `400/401/404/503` | Verifies before parsing; `pay:<event.id>` dedupe; Sale+outbox+audit one tx; refusals audited portfolio-level |
| `POST /api/webhooks/instagram` | Public + `X-Hub-Signature-256` raw-body HMAC | Meta payload | `200` ack; `401 BAD_SIGNATURE`, `404 UNKNOWN_ACCOUNT` | Signature before write; unknown account/signature audited; deterministic event keys, duplicate `ON CONFLICT DO NOTHING` |
| `GET /go/[token]` | Public + 6/min | path token (query ignored) | `302` to stored targetUrl, or `404` sentence page | U6 active affiliate link branch first (ClickOut + Pending outbox click in one tx); falls through to legacy shop `openLink` |

## 6. New learning (U7) routes

| Method & path | Auth | Request / query | Success / failures | Notes |
|---|---|---|---|---|
| `GET /api/learning/analyses` | u1 owner | `projectId` | `200` weekly analyses (no answer text) | Project-scoped |
| `GET /api/learning/experiments` | u1 owner | `projectId` | `200` experiments | |
| `GET /api/learning/metrics` | u1 owner | `projectId` | `200` C7 MetricsView | From `metricsVault` over learning projection |
| `GET /api/learning/ops` | u1 owner | `projectId` | `200` bounded summary (no PII) | Counts/playbook/experiments/latest analysis/plan change |
| `GET /api/learning/plan-changes` | u1 owner | `projectId` | `200` plan changes list | |
| `POST /api/learning/plan-changes` | u1 owner + same-origin | `{projectId, scope: learningPlanScopeValue.enumValues, ...}` | `200` proposal | Validates same-project U3 DecisionRecord; submits one U4 ReviewItem via ReviewDesk |
| `POST /api/learning/plan-changes/[planChangeId]/sync` | u1 owner + same-origin | `{projectId}` | `200` synced approval binding | Exact U4 approval binding |
| `GET /api/learning/playbook` | u1 owner | `projectId` | `200` bounded entries | |
| `POST /api/learning/playbook` | u1 owner + same-origin | `{projectId, kind, gate?, outcome?, evidence...}` | `200` entry | Owner manual pattern upsert; transaction + audit |
| `POST /api/learning/playbook/[entryId]/retire` | u1 owner + same-origin | `{projectId}` | `200` retired entry | State-conditional retirement; evidence kept forever |
| `POST /api/learning/weekly/run` | u1 owner + same-origin | `{projectId}` | `200` WeeklyAnalysisView | Owner-triggered weekly analysis |
| `POST /api/learning/weekly/[analysisId]/answer` | u1 owner + same-origin | `{projectId, answer...}` | `200` updated analysis | Owner answer to failure-pivot question |
| `POST /api/learning/tick` | tick token | none | `200` summary / `401 TICK_UNAUTHORIZED` | See section 1 |

## 7. U8 Console BFF routes (`POST /api/console/*`)

Every route uses `consoleGuard(request, { write: true })` — DB open, U1 owner
session (`401 UNAUTHENTICATED`), same-origin (`403 FORBIDDEN`), then strict zod
body (`400 INVALID_INPUT`), then `ownedProject` (`404 NOT_FOUND`) — and
`consoleRefusal` for closed code/status mapping. All are `dynamic` POST JSON.

| Path | Body (see `foundation/console/validation.ts`) | Delegates to | Result |
|---|---|---|---|
| `/api/console/projects` | `createProjectBodySchema` | `projectRepo.create` + optional Instagram connect | New project + settings + lifecycle + audit |
| `/api/console/projects/[projectId]/lifecycle` | `lifecycleBodySchema` | `projectRepo.setLifecycle` + `applyLifecycleHooksInTransaction` | Transitioned lifecycle; illegal move 409 |
| `/api/console/settings` | `settingsBodySchema` | `projectRepo` + `setAutonomyMode` | Updated project settings/autonomy |
| `/api/console/run` | `runBodySchema` | `provider/operations.runNow` (U2 confirmation workflow) | Owner-triggered run result |
| `/api/console/operations/preview` | `previewBodySchema` | `provider/operations.previewOperation` | Cost/quality preview |
| `/api/console/operations/confirm` | `confirmBodySchema` | `provider/operations.confirmOperation` | Immutable confirmed-operation snapshot |
| `/api/console/providers/switch` | `providerSwitchBodySchema` | `provider/operations.switchProvider` | Provider config change |
| `/api/console/caps/raise` | `capsRaiseBodySchema` | `ledger.setPortfolioCap` | New portfolio cap + caps view |
| `/api/console/caps/overcap` | `capsOvercapBodySchema` | `ledger.authorizeOverCap` | Single-use pending over-cap authorization |
| `/api/console/instagram/connect` | `instagramConnectBodySchema` | `instagram/connection.connectInstagramWithToken` | Verified + encrypted connection |
| `/api/console/instagram/disconnect` | `instagramDisconnectBodySchema` | `instagram/connection.disconnectInstagram` | Disconnected, history kept |
| `/api/console/decide` | `decideBodySchema` | `content/reviewDesk` `approveItem` / `editReviewItem` / `rejectItem` | Review decision + audit |
| `/api/console/studio/open` | `studioOpenBodySchema` | `content/reviewDesk.submitForReview` | Review item submitted |
| `/api/console/studio/retry` | `studioRetryBodySchema` | `provider/operations.consumeOperationConfirmation` + `content/renderService.retryRender` | Retried render |
| `/api/console/brain/research` | `researchBodySchema` | `brain/researchDesk.runResearch` (+ operation confirmation) | Research report/strategy |
| `/api/console/brain/ask` | `askBodySchema` | `brain/brainAsk.askBrain` | Grounded answer or refusal |
| `/api/console/brain/plan-change` | `planChangeBodySchema` | `learning/readModels.proposeLatestDecisionPlanChange` | Plan change proposal via U4 |
| `/api/console/learning/run` | `learningRunBodySchema` | `learning/weeklyAnalysis.runWeeklyAnalysis` | Weekly analysis |
| `/api/console/learning/answer` | `learningAnswerBodySchema` | `learning/planChange.recordOwnerAnswer` | Recorded owner answer |
| `/api/console/refunds` | `refundBodySchema` | `content/reviewDesk.authorizeRefund` + `commerce/refund.executeRefund` | Authorized + executed refund |
| `/api/console/refunds/[refundId]/resolve` | `refundResolveBodySchema` | `commerce/refund.resolveUncertainRefund` + `commerce/repo.getRefund` | Manual refund reconciliation |
| `/api/console/data/requests` | `dataRequestBodySchema` | `commerce/privacy.createDataRequestService` / `processDataRequest` | Privacy export/deletion request |

## 8. Notes on contracts and errors

- Canonical hash contracts live in `src/shared/contracts/v1.ts`
  (`publish:v1`, `dm:v1`, `refund:`, review-kind hashes) and are shared by U4
  approvals, U5 publish/DM checks, U6 refunds.
- Closed unit error codes: U2 `MoneyErrorCode` + provider codes; U4
  `ContentError` codes; U5 `InstagramErrorCode`; U6 `COMMERCE_ERROR_CODES` (19
  codes); U7 `LEARNING_ERROR_CODES` (9 codes); U9 `OpsErrorCode` (21 codes).
- The API surface is dual-generation: legacy routes use legacy `OwnerSession`
  (`requireOwner` over legacy `session` rows) while newer routes use u1
  `ownerFromRequest`/`guard`; both share the `ai_founder_session` cookie name
  and cookie seal helpers (`src/foundation/auth/session.ts`), and u1
  `issueOwnerSession` mirrors a legacy session row into `owner_session`.
- See `code-quality-assessment.md` for the observed edge-middleware caveat on
  `/api/webhooks/*` and `/api/*/tick`.
