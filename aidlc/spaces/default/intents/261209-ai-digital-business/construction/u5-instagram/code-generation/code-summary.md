# Code Summary — u5-instagram

## What was built

U5 Instagram is the only Instagram caller and owns `InsightSnapshot`. It adds migration `drizzle/0010_u5_instagram.sql` with six additive tables, the C10 `InstagramClient` + stub seam, connection/reconnect guard, idempotent publication with C10 reconciliation and owner-visible `ManualReview`, C12 webhook intake with deterministic event keys/comments, insights with C7 `MetricsPort` facts, DM 24h window/approved reply/reconciliation, owner routes, webhook route and bounded tick drains.

### Implementation deviation (documented)

The approved plan named tables `publication`, `comment`, etc. The retired foundation already owns tables `publication` (0001_voice) and `comment` (0000_init), so all six U5 tables use the `instagram_` prefix: `instagram_publication`, `instagram_insight_snapshot`, `instagram_comment`, `instagram_conversation`, `instagram_dm_message`, `instagram_webhook_event`. Retired tables and modules were left untouched. `DmMessage.updated_at` was added as the technical column required by the planned `instagram_dm_message(project_id, state, updated_at desc)` listing index.

| Area | Source | Tests |
|---|---|---|
| Schema/migration | `drizzle/0010_u5_instagram.sql`, `src/foundation/db/u5-schema.ts`, exports in `src/foundation/db/schema.ts` and `src/db/schema.ts`, `tests/setup.ts` clear helper | `tests/instagram/schema.test.ts` |
| Repository/connection | `src/foundation/instagram/repo.ts`, `connection.ts`, `errors.ts` | `tests/instagram/repo.test.ts`, `connection.test.ts` |
| C10 client | `src/foundation/instagram/client.ts` — fetch adapter with 30 s timeout, 429→RATE_LIMITED(retryAfterSeconds), 401/403/190→TOKEN_REVOKED, 5xx→UNKNOWN_OUTCOME, explicit reconciliation reads `listRecentMedia` (50/page) and `listRecentMessages` (20/page visibility limit), local-only markers | `tests/instagram/client.test.ts` |
| Publication | `src/foundation/instagram/publication.ts` — version/contentHash-bound intent, job `instagram_publish`, fresh auth on call edge, Published/Reconciling/RateLimited/ManualReview/Failed/BlockedReconnect, provider-field reconciliation, atomic ManualReview claim (`FOR UPDATE` + conditional state/attempt update), confirm-existing with unique partial `platform_post_id` claim | `tests/instagram/publication.test.ts` |
| Webhook/comments | `src/foundation/instagram/webhook.ts`, `comments.ts` — raw HMAC timing-safe, project resolution before write, portfolio-level `instagram.webhook_refused` audit for 401/404, deterministic event key, `ON CONFLICT DO NOTHING` duplicate, atomic event+domain+audit, comments/mentions, inbound DM upsert | `tests/instagram/webhook.test.ts`, `tests/api/u5-webhook.test.ts` |
| Insights | `src/foundation/instagram/insights.ts` — source/level validation, deterministic `dedupeKey`, ≤500-row chunks, C7 fact payloads/factIds, no own_go_redirect, owner pull job | `tests/instagram/insights.test.ts` |
| DM | `src/foundation/instagram/dm.ts` — inbound window/reopen, send-time 24h check, approved reply/hash, nullable providerMessageId states, job `instagram_dm`, ListRecentMessages reconciliation/ManualReview, atomic owner resolution, outcome facts without raw text/PII | `tests/instagram/dm.test.ts` |
| Runtime/routes/tick | `runtime.ts`, `tick.ts`, `src/app/api/instagram/route.ts`, `src/app/api/webhooks/instagram/route.ts`, `src/app/api/instagram/tick/route.ts`, modified `src/app/api/tick/route.ts` (U5 reserved slice before U4 render drain) | `tests/api/u5-instagram.test.ts`, `tests/api/u5-tick.test.ts` |
| NFR verification | log/PII/audit shape, failure reason safety, module-graph isolation, 10,000-row insight fixture, timing stub, no live calls | `tests/instagram/nfr-verification.test.ts` |

## Key behaviors

- **Publishing:** `startPublication` validates the U4 approved item/version/hash, recomputes the C10 hash via `shared/contracts/v1` (with `single_image -> image`), creates one Pending intent + one `instagram_publish` job per `(projectId, reviewItemId, version, contentHash)`, and is replay-idempotent. The worker consumes exactly one fresh single-use authorization on the call edge; a second version creates a new intent/new operationRef and can never reuse an old Publication.
- **Uncertain outcomes:** timeout/network/5xx/unknown never auto-resend. Reconciliation calls explicit C10 lists using only provider-returned fields. Unique unclaimed match -> Published/Sent; failed/incomplete/visibility-limited listing -> Reconciling `RECONCILIATION_UNAVAILABLE`; multiple/claimed match -> ManualReview `RECONCILIATION_AMBIGUOUS`; complete clean no-match -> ManualReview `OUTCOME_UNKNOWN`. ManualReview exposes recovery instructions and supports confirm-existing (no provider call) or explicit new attempt via an atomic state-conditional claim (one winner, one job, one consumed auth/call). Meta messaging's 20-most-recent-messages visibility limitation is documented and enforced (page limit 20, complete=false when limited).
- **C12 webhooks:** HMAC-SHA256 over raw body; invalid signature -> 401 + portfolio-level audit (`projectId=null`, subject `signature_failure`) with no domain rows; unknown account -> 404 + portfolio-level audit (`unknown_account:<hash prefix>`) with no domain rows; event key = `sha256("ig-webhook:v1:"+projectId+":"+entryId+":"+field+":"+value.id+":"+verb+":"+time+":"+canonicalValue)`, so distinct later events for the same object are processed while duplicates are no-ops. Accepted events write WebhookEvent + comment/DM + audit in one transaction.
- **Security:** all reads/writes use `scope(projectId)` or owner-guarded routes; token access goes through U1 SecretStore only in the default production adapter; no token/caption/DM text/participant/author refs/app secret in logs, errors, audit details or MetricsPort facts; no U5 code approves/edits review items, sells, checks out, refunds, or writes other units' tables; only client.ts refers to provider endpoints.

## Test command

`npx vitest run tests/instagram tests/api/u5-instagram.test.ts tests/api/u5-webhook.test.ts tests/api/u5-tick.test.ts` — 12 files, 78 tests passed. `npm run typecheck` clean; `npx eslint` on new/modified files has 0 errors (unused-import warnings remain on a few files). Coverage floor/build are verified by the unit checkpoint command in Build and Test/checkpoint.

Review-01 fixes applied before completion: provider request bodies send no `operation_ref`/local correlation metadata; reconciliation pagination follows cursor pages when `complete=false` with `nextCursor` and treats missing cursor/full 20-message page as incomplete; publish-success unique `platform_post_id` conflicts become `ManualReview RECONCILIATION_AMBIGUOUS` without resend; replaying an existing inbound `providerMessageId` no longer extends/reopens the DM window.

## Deliberately left out

U8 screens (banner, DM view), U4 rendering/approval changes beyond reading existing records/authorization, U6 sales/checkout/refunds/privacy, U7 learning projection, U9 CI/deploy packaging. No paid service introduced; no live Instagram/Meta call in tests.
