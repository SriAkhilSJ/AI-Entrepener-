# Infrastructure Specification — U5 Instagram

Derived from `nfr-design/*`, `functional-design/functional-spec.md`, `inception/domain-design/components.md` (Publisher) and `inception/contract-design/contract-summary.md` (C1, C3, C7, C9, C10, C12, C16).

## Deployment

| Facet | Choice | Rationale |
|---|---|---|
| Compute model | Same single Next.js deployable pinned to the Render free web service for production v1 (Node 22) with a free external keep-alive ping every 10 min to `/api/health`; Vercel Hobby is not used for the revenue-earning v1 deploy (non-commercial terms) and may only be used for previews; no new service, container or host | team practice: free hosting only in v1, Render free tier accepted; keep-alive prevents idle spin-down so webhook/tick requests stay warm; one deployable |
| Networking topology | Outbound HTTPS only to official Instagram Graph API; inbound public webhook at `/api/webhooks/instagram` (HMAC-SHA256 verified); all other routes owner-session authenticated; no VPC or paid gateway | C10 outbound + C12 inbound; no AWS/paid network resources; webhook needs public HTTPS only |
| Storage strategy | Same Postgres (production `pg` pool max 4; tests PGlite) with one additive U5 migration `drizzle/0010_u5_instagram.sql` creating `publication`, `insight_snapshot`, `comment`, `conversation`, `dm_message`, `webhook_event`. Exact indexes: `publication(project_id, state, updated_at desc)`, unique `publication(project_id, operation_ref)`, `publication(project_id, review_item_id, version, content_hash)`, unique partial `publication(project_id, platform_post_id) WHERE platform_post_id IS NOT NULL`, `insight_snapshot(project_id, level, fetched_at desc)`, unique `insight_snapshot(dedupe_key)`, `comment(project_id, received_at desc)`, unique `comment(project_id, provider_comment_id)`, unique `conversation(project_id, participant_ref)`, unique `dm_message(project_id, provider_message_id)` (provider_message_id nullable for outbound Pending/RateLimited/Reconciling/ManualReview/Failed/BlockedReconnect; required for inbound Received/outbound Sent; Postgres unique permits multiple nulls), unique `dm_message(project_id, operation_ref)`, `dm_message(project_id, conversation_id, created_at desc)`, `dm_message(project_id, state, updated_at desc)`, unique `webhook_event(project_id, provider_event_id)`. No object store (media stays in U2 MediaStore) | one deployable, free tier; migration additive and reversible by redeploy; exact list prevents omission of dm_message(project_id, state, updated_at desc) |
| Environments | Dev/local (PGlite), production on free host from `main`; no staging environment at this scale | team deployment practice; no paid environment |
| IaC approach | Application code + SQL migration + existing deploy config; no cloud IaC resources for U5 | U5 adds no cloud service or infrastructure resource |
| Resource sizing | Shared Node process and Postgres pool; `POST /api/tick` has `export const maxDuration = 60`, total wall-clock budget 50 s. Order: clock handler -> U5 drain reserved slice first (at most 10 jobs or 15 s claim cutoff; in-flight call bounded by 30 s timeout/abort, so U5 slice <= 45 s) -> U4 content render drain using remaining slice (stop claiming at total 50 s). A dedicated `POST /api/instagram/tick` (same `X-Tick-Token`) is available for isolated U5 draining. Insight rows chunked <= 500 per transaction; owner enqueue p95 <= 300 ms, banner query p95 <= 200 ms, webhook p95 <= 500 ms warm (cold starts measured/reported separately); heavy Instagram calls run async via U2 jobs, never in request path | free-tier request limits and NFR23/24 bounds; U5 cannot be starved by U4 renders; total tick fits 60 s route limit |
| Secrets/config | Meta app secret and Instagram tokens configured/rotated before U5 live (tokens stored via U1 `SecretStore.put(projectId, "instagram_token")` encrypted at rest; app secret in server env only, never in client bundle/logs); Instagram API base URL/server config in env; no paid SDK | FR6.1, NFR25.1/25.3, C3; earlier-flagged secret rotation required before live U5 |
| Background jobs | U2 job runner kinds `instagram_publish`, `instagram_dm`, `instagram_insights`; `POST /api/tick` runs the reserved U5 slice then U4 drain, and `POST /api/instagram/tick` drains U5 alone (same tick token); `instagramClient` production adapter + stub seam for tests | NFR28.1/28.3; no separate queue/broker; U5 not starved |

## Infrastructure Services

| Service | Role | Configuration | Notes |
|---|---|---|---|
| Postgres (existing) | database | six U5 tables; project-scoped indexes; unique keys `(project_id, operation_ref)`, `dedupe_key`, `(project_id, provider_comment_id)`, `(project_id, participant_ref)`, `(project_id, provider_message_id)`, `(project_id, provider_event_id)`; chunked insight writes <= 500 rows | same instance; no new DB |
| U2 Job runner (existing) | queue/worker | kinds `instagram_publish`, `instagram_dm`, `instagram_insights`; lease/retry; bounded tick claim | no external broker |
| U2 MediaStore (existing) | media storage | read-only use by U5 to validate approved rendered media (PNG/MP4) | U5 never writes/replaces media |
| U1 SecretStore (existing) | secrets | `instagram_token` per project; Meta app secret in server env | no secret in client bundle/logs |
| Instagram Graph API (external) | platform | official API via `InstagramClient` C10; 30 s timeout; definitive 429 rate limit schedules retry under fresh authorization/attempt<3; timeout/network/5xx/unknown reconciles without automatic resend and unresolved enters ManualReview | free API; no paid service |
| Inbound webhook `/api/webhooks/instagram` | ingress | C12; raw-body HMAC-SHA256 timing-safe; 401/404 audited portfolio-level; duplicate `ON CONFLICT DO NOTHING` -> 200 no-op; C12 OpenAPI extended with 404 Unknown account (audited, no domain row) in the same change | same deployable; no extra server |
| C16 `/api/health`, `/api/ready` (U9-owned, existing) | health | U9 exposes only generic liveness/readiness; no U5 project data/counts/state | authenticated banner/health surfaces only in U8 |

## Shared Infrastructure

| Shared Resource | Owner Unit | Consumer Units | Access Boundary |
|---|---|---|---|
| Postgres database/migrations | U1/U2 | U5 (own tables only) | U5 writes only its six tables; no other unit's table writes |
| U1 `InstagramConnection` + `SecretStore` | U1 | U5 | U5 reads/updates connection via U1 repository; token via `Secret.get(projectId, "instagram_token")` only in adapter |
| U2 Job runner / `POST /api/tick` | U2 | U5, U4 | U5 claims only its three kinds; U4 render drain budget separate |
| U2 MediaStore | U2 | U5 (read), U4 (write) | media ids validated same-project through MediaStore; U5 never replaces approved media |
| U4 ReviewDesk / `approvalGate` | U4 | U5 | U5 calls `authorize` and `consumeAuthorization`; never creates ReviewItem/Approval |
| U2 `MetricsPort` (C7) | U2 declares / U7 implements | U5 | `recordFact` with deterministic factId; U7 never reads InsightSnapshot directly |
| U1 audit `Chronicle` | U1 | U5 | append-only; portfolio-level null-project audit only for unresolved webhook refusals |
| U3/U4 ProviderHub drafting | U2/U3/U4 | U5 | U5 makes no direct model call; drafting delegated and reservation-bound |

## Failure and recovery

- Instagram API outage/timeout: 30 s timeout, failure/schedule state persisted on Publication/DmMessage, visible to owner; controlled retry via reconciliation, never duplicate post/message; job lease reclaim on worker crash.
- Webhook invalid signature/unknown account: 401/404, portfolio-level audit, no domain row; replay/concurrent duplicate: 200 no-op via `ON CONFLICT DO NOTHING`; accepted event atomic.
- Broken/revoked token: connection state `Revoked`/`Error` or `Disconnected` blocks calls, banner shown; `TOKEN_REVOKED` sets BlockedReconnect; reconnect to `Connected` clears banner.
- Database outage: U1/U2 `StoreUnavailable`; no partial writes; migration additive and redeploy rollback.
- Crash after Authorization consumption before Instagram call: Publication lease-reclaim path enters `Reconciling` (not re-send directly), reconciles via C10 `listRecentMedia` provider-returned fields (Meta does not guarantee immediate/consistent visibility of a newly accepted post; absence from a complete listing is not proof) before any resend; a unique unclaimed match records Published without reposting; failed/incomplete listing stays Reconciling `RECONCILIATION_UNAVAILABLE` (no resend); multiple/claimed match enters ManualReview `RECONCILIATION_AMBIGUOUS` (no resend); complete clean no match after window enters ManualReview `OUTCOME_UNKNOWN` (no automatic resend; owner recovery: confirm existing post/provider id or explicit new attempt with fresh authorization/attempt increment under attempt<3). DM Pending in-flight job lease recovery reconciles via C10 `listRecentMessages` (Meta exposes only the 20 most recent messages per conversation, page limit max 20, complete=false when window exceeds visibility limit) first; unique unclaimed match records Sent; failed/incomplete/visibility-limited stays Reconciling `RECONCILIATION_UNAVAILABLE` (no resend); multiple/claimed enters ManualReview `RECONCILIATION_AMBIGUOUS` (no resend); complete clean no match enters ManualReview `OUTCOME_UNKNOWN` (no automatic resend; owner confirm existing message or explicit new attempt with fresh authorization/attempt increment under attempt<3). Publication and DM never resend blindly, never auto-retry an uncertain outcome, never treat absence as proof, and never assume arbitrary provider metadata.

## Cost

No paid service or recurring fee. Instagram Graph API official access, Render free web service and a free external keep-alive ping are used; no new npm dependency is required. Vercel Hobby is not used for the revenue-earning v1 deploy (previews only). Secret rotation (Meta app secret/Instagram tokens) is required before live U5/U6 connections.
