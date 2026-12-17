# Monitoring Design — U5 Instagram

Derived from `nfr-design/observability-design.md`, `security-design.md` and `reliability-design.md`.

## Metrics & KPIs

| Metric | Source | Threshold | Why it matters |
|---|---|---|---|
| `instagram.publish` success ratio | structured log / Publication state | < 80% over 1 h or any Failed at attempt 3 | publish pipeline health; retries exhausted or provider issue |
| publish/DM call timeout count | structured log (`durationMs >= 30000`) | > 3 in 15 min | Instagram latency/auth issue; check timeout and reconciliation |
| rate-limit responses (`RATE_LIMITED`) | structured log / RateLimited rows | > 10 in 1 h | provider quota; verify nextAttemptAt backoff not busy-loop |
| webhook ack latency p95 | request log | > 500 ms (NFR23.3) | free-tier performance regression or dedupe index issue |
| webhook 401/404 refusal count | structured log / audit `instagram.webhook_refused` | any 401 burst (> 5/5 min) or any 404 | bad app secret/forged traffic or misconfigured account binding |
| webhook duplicate replay count | structured log outcome `duplicate` | spike vs accepted | provider retry storm; confirm no duplicate rows |
| connection not `Connected` while items pending | U1 InstagramConnection + pending Publication/DmMessage | age > 15 min | reconnect banner ageing; owner action needed |
| `TOKEN_REVOKED` / BlockedReconnect count | structured log / Publication/DmMessage state | any increase | token expired/revoked; rotate/reconnect |
| ManualReview count | Publication/DmMessage state | any ManualReview | uncertain publish/DM outcome needs owner resolution; never auto-resend, show banner with instructions |
| `WINDOW_EXPIRED` refusal count | structured log | any spike | DM 24-hour window; expected after window passes, spike signals stale replies |
| failed Publication/DmMessage at attempt 3 | state tables | any | terminal failures need owner attention |
| insight pull rows/duplicates | structured log `instagram.insights` | chunk > 500 rows or duplicates > accepted | chunk bound breach or dedupeKey issue |
| `ACCOUNT_ALREADY_BOUND` refusals | structured log / audit | any | account binding conflict; verify U1 connection ownership |
| U5 queue backlog / tick drain lag | U2 job rows (`instagram_publish`/`instagram_dm`/`instagram_insights`) + tick log | queued > 10 or oldest queued > 5 min after tick (or tick returns without draining) | tick drain unable to clear queue; U5 job runner/route issue |

## Alerts

| Alert | Condition | Severity | Routes to |
|---|---|---|---|
| Instagram publish failure | Failed at attempt 3 or success ratio < 80% over 1 h | High | U8 owner console Project banner + `npm run ops -- status` + U1 audit page; owner daily review |
| Webhook auth/anomaly burst | > 5 401s in 5 min or any 404 unknown account | High (security) | U1 audit page portfolio-level entries + `npm run ops -- status` + U8 owner banner; owner daily audit review |
| Rate-limit storm | > 10 RATE_LIMITED in 1 h | Medium | U8 Project banner + `npm run ops -- status`; check nextAttemptAt |
| Connection broken while work pending | connection != Connected with pending Publication/DmMessage for > 15 min | High | U8 owner reconnect banner + `npm run ops -- status` |
| Token revoked | any `TOKEN_REVOKED` | High | U8 owner reconnect banner + U1 audit |
| Terminal publish/DM failure | any Failed at attempt 3 or non-retryable | Medium | U8 owner console + U1 audit |
| Storage unhappy | DB/StoreUnavailable on U5 write/read | High | `/api/ready` non-200 consumed by free uptime monitor + U2/U9 shared readiness alert + `npm run ops -- status` |
| U5 queue stuck / tick drain lag | queued > 10 or oldest > 5 min after tick | Medium | `/api/ready` details (generic) + `npm run ops -- status` + U8 owner banner |
| DM window stale send attempts | repeated `WINDOW_EXPIRED` in short window | Low | review DM listing/queue in U8; `npm run ops -- status` |

## SLIs / SLOs

| SLI | SLO target | Measurement window |
|---|---|---|
| Publish request enqueue availability (authorization + intent row) | 99% of owner requests accepted within 60 s visible status | 30-day rolling |
| Publish idempotency | 0 duplicate platform posts on retry/reconciliation | continuous (every test/deploy) |
| Webhook acknowledgement latency | p95 <= 500 ms warm (Render free service kept warm by 10-min keep-alive ping); cold starts reported separately, not counted in warm SLO | 7-day rolling on free host |
| Webhook authenticity | 100% of invalid/missing signatures refused 401 with no domain write | continuous |
| DM window compliance | 0 outbound DMs sent outside Open 24-hour window | continuous |
| Insight source separation | 0 own-go clicks or account-level readings attributed to a publication without evidence | continuous |
| Connection banner freshness | banner visible within 1 read after connection leaves Connected | continuous |

## Logs & Tracing

- Structured JSON logs via shared logger with events `instagram.publish`, `instagram.webhook`, `instagram.insights`, `instagram.dm`; safe fields only (projectId, publicationId/conversationId/messageId, operationRef, attempt, state, durationMs, failureCode, outcome, counts) — never captions, media bytes, comment/DM text, authorRef, participantRef, raw body, token or app secret.
- Correlation: `projectId` + `operationRef`/`operationMarker` + publicationId/messageId; `instagram.webhook` carries providerEventId/field/outcome; `instagram.insights` carries dedupe/window ids. No distributed tracing backend on free tier — structured correlation fields suffice.
- Audit: every state/refusal change appends U1 audit entry; unresolved webhook refusals use portfolio-level `projectId = null` entry (`instagram.webhook_refused`, subjectKind `webhook_security`, subjectId `signature_failure` or `unknown_account:<hash prefix>`, details `{outcome,status}` only).
- Surfaces: existing structured logs, U1 audit page, U8 authenticated Project banner/connection health panel, existing `npm run ops -- status`; no new paid dashboard. U7 receives C7 `MetricsPort.recordFact` facts; no direct table read by U7.
- C16 readiness: generic checks only; no project data, counts, connection state or error detail in `/api/health` or `/api/ready`.
