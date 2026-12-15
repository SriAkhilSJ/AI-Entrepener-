# Logical Components — U5 Instagram

| Component | Responsibility | Failure domain / blast radius |
|---|---|---|
| `instagramClient` | `InstagramClient` adapter implementing C10 (`publish`, `fetchInsights`, `fetchComments`, `sendDm`) over built-in fetch with 30 s timeout; production adapter + stub seam; only component importing the Instagram client | external Instagram outage affects only U5 publish/DM/insight calls; stub seam keeps tests offline |
| `connectionGuard` | Wraps U1 `InstagramConnection` repository: verifies `Connected`, project scope and token presence through U1 Vault; returns banner state; handles `ACCOUNT_ALREADY_BOUND` | a broken connection blocks public calls for that project only; no cross-project effect |
| `publicationService` | Write-before-send Publication intent, C10 hash recompute, authorization request/consume handoff, operationMarker, publish call, reconciliation, rate-limit/retry/attempt state machine | publish failures visible on that Publication; no duplicate post |
| `webhookHandler` | `POST /api/webhooks/instagram`: raw-body HMAC verification, project resolution by providerAccountId, dedupe, atomic event intake, 401/404 audit, 200 replay | malformed/unknown/unsigned webhook writes nothing; verified event transaction atomic |
| `insightService` | `fetchInsights` pull, source/level separation, chunked upsert (<= 500 rows), dedupeKey, C7 `MetricsPort.recordFact` emission | repeated pull idempotent; no own_go_redirect rows in U5 |
| `commentService` | Verified comment/mention storage, plain-text handling, state transitions, no auto-reply | comment intake isolated; no public reply without U4 approval |
| `dmService` | Conversation window/open/close/reopen, inbound message upsert, approved reply check, DM hash recompute, outbound intent/marker/reconciliation/retry state machine, outcome recording | DM failures visible on that DmMessage; 24h window enforced; no duplicate send |
| `instagramRepo` | Project-scoped repository for the six U5 entities with `scope(projectId)` and indexes | any missing/foreign projectId refused `MissingProjectScope`/NotFound |
| `instagramRoutes` | Authenticated owner routes for connect/reconnect status, manual publish/retry/DM send/close conversation, insight pull, list publications/DM/comments; webhook route per C12; owner session + CSRF where write | routes never expose token or PII; webhook route unauthenticated only with signature check |
| `metricsBridge` | Maps InsightSnapshot/DM outcomes to C7 MetricsPort facts with deterministic factId | U7 reads only through MetricsPort; U5 owns InsightSnapshot table |

Shared rules: every record carries `projectId`; every state change appends one audit entry; logs carry safe metadata only; no U5 code approves content, sells, charges, renders or writes U4/U6/U7 tables; Redis/queue/object store none — same Next.js deployable, Postgres, U2 job runner and MediaStore.
