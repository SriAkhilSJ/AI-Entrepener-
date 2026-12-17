# Monitoring Design — U6 Commerce

Derived from `nfr-design/observability-design.md`, `security-design.md`, `reliability-design.md`, `performance-design.md`, `scalability-design.md`, `logical-components.md`, `functional-design/functional-spec.md` and `inception/contract-design/contract-summary.md` (C7, C12, C16).

## Metrics & KPIs

| Metric | Source | Threshold | Why it matters |
|---|---|---|---|
| listing preview latency p95 | request log | > 300 ms (NFR29.1) | public listing gate performance regression or missing index |
| webhook ack latency p95 | request log | > 500 ms warm (NFR29.3; cold starts measured separately) | free-tier performance regression, dedupe index or inline call leak |
| `/go` redirect latency p95 | request log | > 300 ms (NFR29.4) | redirect path/insert index regression |
| checkout request latency p95 (excl provider) | request log | > 500 ms (NFR29.2) | authorization/insert path regression |
| commission import duration (10k rows) | `shop.commission_import` log / timing | > 10 s (NFR29.6) or chunk > 500 rows | chunk bound or parser regression |
| `payment.webhook` outcome counts | structured log `payment.webhook` | any `bad_signature`/`invalid_body`/`unknown_ref`; spike in `duplicate` vs `accepted`; any `amount_mismatch` | bad secret/forged traffic/misconfigured checkout or provider mismatch |
| `shop.sale` count vs accepted payment events | logs + Sale rows | accepted confirmed payment with no Sale beyond 1 tick | webhook handling/transaction defect or duplicate suppression issue |
| refund `Processing` backlog | `commerce_refund` state / `shop.refund` | any Processing older than 10 min; batch capped at 100 | uncertain refund awaiting webhook/getRefund reconciliation |
| `getRefund` reconciliation outcome | `shop.refund` / tick log | failures/Processing/NotFound without resolution; refund reconcile elapsed near the 15 s claim cutoff or tick near 45 s budget | provider lookup unavailable or slow; remaining rows next tick |
| delivery expired/exhausted counts | `shop.delivery` / Delivery state | sustained rise vs issued count | normal limit/expiry or abuse; check link expiry logic |
| `DELIVERY_UNAVAILABLE` (deliveryLink timeout/error) count | `shop.delivery` / audit `delivery.link_failed` | any occurrence | MediaStore outage or 60 s timeout; paid-undelivered customer impact |
| outbox Pending/failed count | `commerce_fact_outbox` + `shop.fact_drain` | Pending `attempts >= 3` or oldest Pending > 15 min | C7 fact delivery failure/backlog; facts not reaching U7 |
| `shop.fact_drain` batch metrics | structured log (`processed`, `sent`, `failed`, `durationMs`) | processed > 200 or failed > 0 | drain bound/partial failure; retry backoff working |
| retention sweep count and schedule | `privacy.retention` + audit `retention.swept` | last run older than 48 h or rowsAffected unexpected | missed retention schedule or policy issue; ensure financial retention intact |
| private-data refusal code rates | structured log/audit closed codes | any `LISTING_NOT_APPROVED`, `APPROVAL_*`, `PROJECT_PAUSED` burst | approval-gate misuse or stale listing public risk |
| `/api/ready` non-200 | uptime monitor / health | any | DB/store outage; shared readiness alert |

## Alerts

| Alert | Condition | Severity | Routes to |
|---|---|---|---|
| Payment webhook security/anomaly burst | any `bad_signature` burst (> 5 in 5 min) or any `invalid_body`/`unknown_ref`/`amount_mismatch` | High (security) | U1 audit page portfolio-level entries (projectId null) + `npm run ops -- status` + U8 owner banner; owner daily audit review |
| Sale/Checkout inconsistency | accepted confirmed payment without Sale beyond 1 tick, or duplicate Sale attempt | High | U8 owner console + `npm run ops -- status` + U1 audit; check webhook transaction/dedupe |
| Refund Processing backlog | Processing refund older than 10 min or `commerce_refund_reconcile` not clearing | High | U8 owner console Sales panel + `npm run ops -- status`; verify webhook/getRefund reconciliation, no auto-resend |
| C7 outbox backlog/failure | Pending rows attempts >= 3 or oldest > 15 min or `shop.fact_drain` failed > 0 | Medium | `npm run ops -- status` + U8 owner banner; check C7 port and backoff |
| Delivery unavailable/timeout | any `DELIVERY_UNAVAILABLE` or `delivery.link_failed` | High | U8 owner console + `npm run ops -- status` + audit; check MediaStore/deliveryLink |
| Delivery expiry/exhaustion spike | sudden rise in Expired/Exhausted or download limit refusals | Medium | U8 Sales panel + `npm run ops -- status`; verify 7d/5 rules |
| Retention sweep missed | last `privacy.retention`/audit sweep older than 48 h | Medium | `npm run ops -- status` + U8 owner banner; check tick runner |
| Approval/listing refusal burst | repeated `LISTING_NOT_APPROVED`/`APPROVAL_*`/`PROJECT_PAUSED` | Medium | U8 owner console + U1 audit; verify U4 approval binding |
| Storage/DB unhappy | `StoreUnavailable` on U6 read/write or `/api/ready` non-200 | High | `/api/ready` non-200 consumed by free uptime monitor + U2/U9 shared readiness alert + `npm run ops -- status` |
| U6 tick drain lag | U6 tick jobs overdue beyond next scheduled tick, or dedicated tick hits the 15 s refund cutoff / 40 s local job claim cutoff repeatedly, or retention sweep hits the 10-project/tick cap | Medium | `/api/ready` generic details + `npm run ops -- status` + U8 owner banner |

## SLIs / SLOs

| SLI | SLO target | Measurement window |
|---|---|---|
| Public listing/checkout availability | visible status within 60 s for API requests; owner enqueue/checkout request accepted per NFR29 | 30-day rolling |
| Webhook acknowledgement latency | p95 <= 500 ms warm (Render free service kept warm by 10-min keep-alive ping); cold starts reported separately | 7-day rolling on free host |
| Payment webhook authenticity | 100% invalid/missing signatures refused 401 with portfolio-level audit and no domain write | continuous |
| Sale idempotency | 0 duplicate Sales per Checkout on replay/concurrent webhook; unique `Sale.checkoutId` and `providerPaymentId` | continuous |
| Refund safety | 0 refunds without consumed owner console authorization; 0 automatic resends while Processing; mismatch never applied to another Sale | continuous |
| Delivery privacy/limits | 0 public/unlimited links; 0 downloads beyond 5 or after 7 days; 100% timeout responses 503 with no mutation | continuous |
| C7 fact idempotency/outbox isolation | 0 duplicate facts; webhook/redirect/import succeed when C7 unavailable | continuous (every test/deploy) |
| Retention enforcement | financial Sale/Refund/Delivery never hard-deleted; second sweep rowsAffected = 0; policy applied within schedule | continuous |
| Project isolation | 0 cross-project reads/writes; foreign records NotFound | continuous |

## Logs & Tracing

- Structured JSON logs via the shared logger with the exact closed events from `observability-design.md`: `shop.listing`, `shop.checkout`, `shop.sale`, `shop.delivery`, `shop.refund`, `shop.click`, `shop.commission_import`, `shop.content_deal`, `privacy.request`, `payment.webhook`, `shop.fact_drain`, `privacy.retention`; every event carries exactly its listed fields/types and no extra free-text fields. No customer PII, raw webhook body, signature, secret, card data, raw IP/user-agent or provider payload.
- Correlation: `projectId` (null only for unresolved portfolio-level webhook refusals) plus the event's entity ids (`listingId`, `checkoutId`, `saleId`, `deliveryId`, `refundId`, `linkId`, `dealId`, `requestId`, `policyId`); `payment.webhook` carries `providerEventId`/`eventType` nullable (null only for `bad_signature`/`invalid_body`) plus `outcome`/`httpStatus`. No distributed tracing backend on free tier — structured correlation fields suffice.
- Audit: every public action/state change appends one U1 audit entry `{ projectId: string | null, actor: "owner" | "system" | "worker", occurredAt, action, reasonCode }` in the same transaction with no PII/secrets/raw body; unresolved payment webhook refusals (401/400/404) use the identical portfolio shape `projectId = null`, actor `system`, action `payment.webhook`, reasonCode equal to refusal code, details exactly `{ providerEventId: string | null, eventType: string | null }` (nulls for 401/400; event id/type for 404). Closed refusal code set: APPROVAL_STALE, APPROVAL_NOT_ACTIVE, APPROVAL_SCOPE_MISMATCH, PROJECT_PAUSED, INVALID_INPUT, NOT_FOUND, LISTING_NOT_APPROVED, INVALID_STATE_TRANSITION, BAD_SIGNATURE, INVALID_WEBHOOK_BODY, UNKNOWN_REF, AMOUNT_MISMATCH, DELIVERY_EXPIRED, DOWNLOAD_LIMIT, DELIVERY_REVOKED, DELIVERY_UNAVAILABLE, REFUND_PROCESSING, REFUND_EXCEEDS_AMOUNT, DATA_REQUEST_FAILED.
- Surfaces: existing structured logs, U1 audit page, U8 authenticated Project Sales/ops panels, existing `npm run ops -- status`, free uptime monitor on `/api/ready`; no new paid dashboard. U7 receives C7 `MetricsPort.recordFact` facts only (via outbox); refund reversal via U6 Shop query port; no direct table read by U7.
- C16 readiness: `/api/health` and `/api/ready` expose only generic liveness/version and generic checks; no project data, counts, retention state or error detail.
