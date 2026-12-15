# Unit Test Instructions — u5-instagram

## Framework and environment

- Vitest 3 (`npm run test` / `npx vitest`), Node 22, one fork, PGlite in-process Postgres for tests, same helpers as U1–U4 (`tests/setup.ts` `freshDb` + `clearInstagramTables`).
- No live external call: `src/foundation/instagram/client.ts` production adapter and a test stub implement the same `InstagramClient` interface including reconciliation reads `listRecentMedia`/`listRecentMessages`; webhook HMAC uses a test app secret; no Meta/Instagram network call in any test.
- Coverage floor: lines/statements/functions 80, branches 75 (existing `vitest.config.ts`); fixed cross-unit C10 hash vector from `contracts/v1` is asserted (no re-serialization drift). Publication.version + contentHash binding, deterministic webhook event key (distinct events for same provider object), Meta API visibility limitations (media listing not guaranteed immediate/consistent; DM only 20 most recent messages per conversation), reconciliation safety (unique match vs unavailable/ambiguous/absent ManualReview never auto-resend) and owner ManualReview resolution are asserted.

## Exact unit command

```bash
npx vitest run tests/instagram tests/api/u5-instagram.test.ts tests/api/u5-webhook.test.ts tests/api/u5-tick.test.ts
```

Run after each business-logic/API layer per the team test-after posture; `npm run typecheck` and `npx eslint` on new/modified files before review. The unit checkpoint command remains `npm run typecheck && npm run lint && npm run test:coverage && npm run build`.

## Test files and scope (Standard strategy, 5–8 per component + integration)

| File | Covers |
|---|---|
| `tests/instagram/schema.test.ts` | six tables/columns/enums/checks/indexes/unique keys; conversation 24h; insight level/publication rule; state-specific constraints; clear helper |
| `tests/instagram/repo.test.ts` | project-scoped repository reads/writes; another project NotFound; unique operationRef/dedupe/provider ids; keyset pagination max 50 |
| `tests/instagram/connection.test.ts` | Connected required; disconnected/revoked/error refuse calls; reconnect restores; ACCOUNT_ALREADY_BOUND; no token leak; cross-project connection NotFound |
| `tests/instagram/client.test.ts` | C10 interface/stub shape including `listRecentMedia` (max 50/page, complete not proof of non-publication) and `listRecentMessages` (Meta 20-most-recent-messages visibility limit, page max 20, complete=false when visibility-limited), timeout abort, RATE_LIMITED retryAfterSeconds, TOKEN_REVOKED, RECONCILIATION_UNAVAILABLE on provider error/incomplete/visibility-limited listing, no payload/token logging |
| `tests/instagram/publication.test.ts` | hash recompute/APPROVAL_STALE; Publication.version/contentHash and no reuse across content versions (v1 Publication cannot publish v2; new intent/new operationRef); auth required/expired/reused/paused; Pending intent + local marker; success Published; reconciliation via listRecentMedia provider fields (unique unclaimed match Published no resend; failed/incomplete listing stays Reconciling RECONCILIATION_UNAVAILABLE no resend; multiple/claimed match enters ManualReview RECONCILIATION_AMBIGUOUS no resend; complete clean zero match enters ManualReview OUTCOME_UNKNOWN and never auto-resends; owner recovery instructions + confirm-existing/new-attempt resolution only); local marker never alters caption/firstComment/hash; rate-limit schedule; attempt cap 3; fresh auth per retry; cross-project |
| `tests/instagram/webhook.test.ts` | HMAC 401 audit no domain rows; unknown account 404 audit no rows; duplicate/concurrent insert 200 no duplicate; deterministic event key design (two distinct later events for same provider object with different verb/payload/time both processed; identical replay deduped); comment/mention/message intake; permitted fields; no auto-reply |
| `tests/instagram/insights.test.ts` | native/story source separation; account/media level; dedupeKey repeated pull; chunk <=500; missing metric absent; C7 fact shape/idempotency; no own_go_redirect in U5 |
| `tests/instagram/dm.test.ts` | 24h window; reopen expired/closed; approved reply only; DM hash literal order; subjectId conversationId; provider_message_id nullable for outbound Pending/Reconciling/ManualReview/Failed/BlockedReconnect and required for inbound Received/outbound Sent; inbound/outbound dedupe; reconciliation via listRecentMessages provider fields (unique unclaimed match Sent; failed/incomplete/20-message-visibility-limited stays Reconciling RECONCILIATION_UNAVAILABLE no resend; multiple/claimed ManualReview RECONCILIATION_AMBIGUOUS no resend; complete clean zero match ManualReview OUTCOME_UNKNOWN never auto-resends; owner confirm-existing/new-attempt; concurrent new-attempt requests allow exactly one winner/job/authorization consumption/call); fresh auth/attempt/rate-limit; crash/lease recovery; outcome facts no PII |
| `tests/instagram/nfr-verification.test.ts` | NFR23 timing with stubs; NFR24 volume/pagination/10,000 rows/500 chunk; NFR25 tenancy/HMAC/event-key dedupe/version binding/auth tuple/no secret-PII/DM window/module graph only Instagram; NFR26 idempotency/retry/reconnect/webhook atomic/same-object distinct events/insight separation/DM recovery/reconciliation unavailable-ambiguous/ManualReview no-auto-resend/Meta 20-message visibility limit/no absence-as-proof; NFR27 log-shape/C7/refusal/audit; NFR28 stub/free-tier/no live call; C10 cross-unit vector; C7 contract shape |
| `tests/api/u5-instagram.test.ts` | owner routes: no session/CSRF/unknown fields; publish -> job -> Published; DM -> job -> Sent; insight pull enqueues job; retry/close; ManualReview view recovery instructions; duplicate platform_post_id claim refused; two concurrent owner new-attempt requests allow exactly one winner/job/authorization consumption/call; true DM Plan Review; cross-project/owner isolation; no secret/PII in response |
| `tests/api/u5-webhook.test.ts` | public webhook: 401 invalid signature, 404 unknown account, 200 duplicate, accepted comment/message path, no cookie needed, responses per C12 |
| `tests/api/u5-tick.test.ts` | tick token required; U5 drain bound; U5 slice before U4; error leaves jobs queued; `/api/instagram/tick` behaves |

## Test-after order

1. Data model: implement migration/schema, then schema test.
2. Repository/connection: implement, then repo/connection tests.
3. Business logic: client stub, publication, webhook, insights, comments, DM — implement each, then its test file.
4. API/routes/tick: implement, then API/webhook/tick tests.
5. NFR verification and log/security tests last.
6. Docs/traceability/source manifest; checkpoint verification is Build and Test's to run.
