# Infrastructure Specification — U5 Instagram

Derived from `nfr-design/*`, `functional-design/functional-spec.md`, `inception/domain-design/components.md` (Publisher) and `inception/contract-design/contract-summary.md` (C1, C3, C7, C9, C10, C12, C16).

## Deployment

| Facet | Choice | Rationale |
|---|---|---|
| Compute model | Same single Next.js deployable on free hosting (Vercel preferred, Render free tier acceptable); no new service, container or host | team practice: free hosting only in v1; U5 is a module in the monolith |
| Networking topology | Outbound HTTPS only to official Instagram Graph API; inbound public webhook at `/api/webhooks/instagram` (HMAC-SHA256 verified); all other routes owner-session authenticated; no VPC or paid gateway | C10 outbound + C12 inbound; no AWS/paid network resources; webhook needs public HTTPS only |
| Storage strategy | Same Postgres (production `pg` pool max 4; tests PGlite) with one additive U5 migration `drizzle/0010_u5_instagram.sql` creating `publication`, `insight_snapshot`, `comment`, `conversation`, `dm_message`, `webhook_event` and the indexes from performance/scalability design; no object store (media stays in U2 MediaStore) | one deployable, free tier; migration additive and reversible by redeploy |
| Environments | Dev/local (PGlite), production on free host from `main`; no staging environment at this scale | team deployment practice; no paid environment |
| IaC approach | Application code + SQL migration + existing deploy config; no cloud IaC resources for U5 | U5 adds no cloud service or infrastructure resource |
| Resource sizing | Shared Node process and Postgres pool; tick drains U5 batch at most 20 jobs / 20 s claim cutoff after U4's max-5 render drain; insight rows chunked <= 500 per transaction | free-tier limits and NFR23/24 bounds |
| Secrets/config | Meta app secret and Instagram tokens configured/rotated before U5 live (tokens stored via U1 `SecretStore.put(projectId, "instagram_token")` encrypted at rest; app secret in server env only, never in client bundle/logs); Instagram API base URL/server config in env; no paid SDK | FR6.1, NFR25.1/25.3, C3; earlier-flagged secret rotation required before live U5 |
| Background jobs | U2 job runner kinds `instagram_publish`, `instagram_dm`, `instagram_insights`; `POST /api/tick` drains them; `instagramClient` production adapter + stub seam for tests | NFR28.1/28.3; no separate queue/broker |

## Infrastructure Services

| Service | Role | Configuration | Notes |
|---|---|---|---|
| Postgres (existing) | database | six U5 tables; project-scoped indexes; unique keys `(project_id, operation_ref)`, `dedupe_key`, `(project_id, provider_comment_id)`, `(project_id, participant_ref)`, `(project_id, provider_message_id)`, `(project_id, provider_event_id)`; chunked insight writes <= 500 rows | same instance; no new DB |
| U2 Job runner (existing) | queue/worker | kinds `instagram_publish`, `instagram_dm`, `instagram_insights`; lease/retry; bounded tick claim | no external broker |
| U2 MediaStore (existing) | media storage | read-only use by U5 to validate approved rendered media (PNG/MP4) | U5 never writes/replaces media |
| U1 SecretStore (existing) | secrets | `instagram_token` per project; Meta app secret in server env | no secret in client bundle/logs |
| Instagram Graph API (external) | platform | official API via `InstagramClient` C10; 30 s timeout; retry only 429/5xx via reconciliation | free API; no paid service |
| Inbound webhook `/api/webhooks/instagram` | ingress | C12; raw-body HMAC-SHA256 timing-safe; 401/404 audited portfolio-level; duplicate `ON CONFLICT DO NOTHING` -> 200 no-op | same deployable; no extra server |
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
- Crash after Authorization consumption before Instagram call: Publication uses Pending/Publishing intent row; DM Pending in-flight job lease recovery reconciles recent messages by operationMarker first, then requires fresh authorization and attempt increment under attempt < 3.

## Cost

No paid service or recurring fee. Instagram Graph API official access and the free host are used; no new npm dependency is required. Vercel Hobby non-commercial consideration remains flagged before the first paid sale; secret rotation (Meta app secret/Instagram tokens) required before live U5/U6 connections.
