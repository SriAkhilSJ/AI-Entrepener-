# Observability Design — U6 Commerce

Derived from `nfr-requirements/observability-requirements.md` (NFR33.1–33.7), reliability NFR32.8/NFR32.9, and contracts C7/C12/C16.

## Structured log events (closed shapes)

Every log line is structured JSON carrying exactly the fields listed in NFR33.1–33.4 and NFR33.7; no extra fields, no customer PII, raw webhook body, secrets, raw IP/user-agent or card data. Correlation fields: `projectId` (or `null` only for unresolved portfolio-level webhook refusals), plus the entity id(s) named by the event (`listingId`, `checkoutId`, `saleId`, `deliveryId`, `refundId`, `linkId`, `dealId`, `requestId`, `policyId`). No free-text fields exist in any U6 log event.

- `shop.listing`, `shop.checkout`, `shop.sale`, `shop.delivery`, `shop.refund`, `shop.click`, `shop.commission_import`, `shop.content_deal`, `privacy.request`: exact fields/types per NFR33.1 and NFR33.3.
- `payment.webhook`: `{ projectId: string | null, providerEventId: string | null, eventType: string | null, outcome, httpStatus }` with outcome/httpStatus fixed mapping accepted=200, duplicate=200, amount_mismatch=200, invalid_body=400, bad_signature=401, unknown_ref=404 (NFR33.2). `providerEventId` and `eventType` are null when the body could not be verified or parsed (`bad_signature`, `invalid_body`); they carry `event.id`/`event.event` for `accepted`, `duplicate`, `amount_mismatch` and `unknown_ref`. Never logs raw body, signature, secret, buyer data or provider payload.
- `shop.fact_drain`: `{ projectId, processed, sent, failed, durationMs }` per drained project batch (NFR33.7).
- `privacy.retention`: `{ projectId, policyId, dataType, action, rowsAffected }` per swept policy (NFR33.7).

## Internal failure events (closed; added during code-generation review)

- `shop.job_failed`: `{ job: "checkout_expiry" | "refund_reconcile" | "fact_drain" | "retention_sweep", reasonCode: CommerceErrorCode }` — exact two-field shape; `reasonCode` is from the closed 19-code set (`CommerceError.code` when available, otherwise `DELIVERY_UNAVAILABLE`); no free-text `message` field; no PII/secrets.
- `shop.request_failed`: `{ route: "buy_checkout" | "delivery_download" | "commerce_tick" | "commerce_owner_route" | "payment_webhook" | "go_redirect", reasonCode: "DELIVERY_UNAVAILABLE" }` — exact two-field shape for unexpected route errors; no free-text `message` field; route responses use closed code `DELIVERY_UNAVAILABLE` (HTTP 503) instead of `ENGINE_ERROR`/`DB_UNAVAILABLE`; no PII/secrets.

## Audit trail (U1 audit)

Every public action/state change appends one U1 audit entry in the same transaction: `{ projectId: string | null, actor: "owner" | "system" | "worker", occurredAt: string (ISO-8601 UTC), action: stable verb, reasonCode: string | null }`, details restricted to safe ids/codes/counts. Representative action verbs: `listing.updated`, `listing.approved`, `checkout.created`, `checkout.expired`, `payment.webhook`, `sale.confirmed`, `delivery.issued`, `delivery.downloaded`, `delivery.link_failed`, `refund.requested`, `refund.reconciled`, `refund.failed`, `affiliate_link.created`, `click.recorded`, `commission.imported`, `content_deal.transitioned`, `privacy.requested`, `privacy.exported`, `privacy.deleted`, `retention.swept`. Portfolio-level unresolved webhook refusals (401 `BAD_SIGNATURE`, 400 `INVALID_WEBHOOK_BODY`, 404 `UNKNOWN_REF`) all use the identical audit shape: `projectId = null`, actor `system`, action `payment.webhook`, reasonCode equal to the refusal code, and details exactly `{ providerEventId: string | null, eventType: string | null }` (both null for 401 and 400 where the body could not be verified or parsed; `event.id` and `event.event` for 404). Audit details never include customer records, email/name/ref values, secrets, card data or raw webhooks.

## Refusal and failure codes (closed set)

The v1 U6 code set is exactly: APPROVAL_STALE, APPROVAL_NOT_ACTIVE, APPROVAL_SCOPE_MISMATCH, PROJECT_PAUSED, INVALID_INPUT, NOT_FOUND, LISTING_NOT_APPROVED, INVALID_STATE_TRANSITION, BAD_SIGNATURE, INVALID_WEBHOOK_BODY, UNKNOWN_REF, AMOUNT_MISMATCH, DELIVERY_EXPIRED, DOWNLOAD_LIMIT, DELIVERY_REVOKED, DELIVERY_UNAVAILABLE, REFUND_PROCESSING, REFUND_EXCEEDS_AMOUNT, DATA_REQUEST_FAILED. Every refusal/failure logs its `reasonCode` from this set and matches the audit `reasonCode`; no alternate spellings, placeholders, other-unit codes or open-ended lists.

## C7 MetricsPort facts (via transactional outbox)

Facts are enqueued in `commerce_fact_outbox` in the same transaction as the domain write and delivered asynchronously by `commerce_fact_drain` calling `MetricsPort.recordFact({ factId, projectId, kind, occurredAt, payload })` with the 5 s C7 timeout. Never called inline; U7 never reads U6 tables directly.

| Fact | factId formula | kind | occurredAt | payload (closed) |
|---|---|---|---|---|
| /go click | `sha256("fact:u6-click:v1:" + projectId + ":" + clickId)` | `click` | `ClickOut.occurredAt` | `{ source: "own_go_redirect", clickId, linkId }` |
| confirmed Sale | `sha256("fact:u6-sale:v1:" + projectId + ":" + saleId)` | `sale` | `Sale.paidAt` | `{ saleId, checkoutId, listingId, providerPaymentId, amountMinor, revenueMinor, currency }` (`revenueMinor = amountMinor`) |
| confirmed CommissionImport row | `sha256("fact:u6-commission:v1:" + projectId + ":" + rowRef)` | `sale` | `CommissionImport.importedAt` | `{ importId, offerId, rowRef, source, amountMinor, revenueMinor, currency, confirmedCommission: true }` |

Estimate commission rows emit no fact. No customer PII in any payload. Refund reversal reaches U8/U7 only through U6's Shop query port exposing updated `Sale.state`/`refundedMinor`/net figures (no invented C7 refund kind). Failure semantics: recordFact failure keeps the outbox row Pending with `attempts + 1` and exponential `nextAttemptAt` (30 s base, max 1 h); it never fails the webhook ack, `/go` redirect or import; duplicate/replay records at most one fact due to deterministic factId + C7 idempotency.

## Operational visibility, SLIs and alerting

- **Owner/U8 authenticated surfaces and ops status:** checkout expiry counts, delivery expired/exhausted counts, refund Processing backlog, webhook invalid/unknown-ref counts, outbox Pending/failed count, last retention sweep counts per project. Health endpoints `/api/health` and `/api/ready` carry no project/customer data (C16).
- **SLI/SLO checks mapped to NFR29/30:** listing preview p95 <= 300 ms; webhook ack p95 <= 500 ms; `/go` 302 p95 <= 300 ms; import 10k rows <= 10 s; outbox drains <= 200 facts in 5 s; duplicate/replay produces 0 extra Sales/Facts; refund Processing reconciliation completes on webhook or next reconcile tick without new authorization; retention sweep idempotent (second run 0 rows).
- **Alert thresholds (local structured logs/ops status; no paid dashboard):** any `payment.webhook` `bad_signature` / `invalid_body` / `unknown_ref` occurrence is surfaced as security/hygiene signal; refund Processing backlog > 0 older than 10 minutes; outbox failed/Pending rows with `attempts >= 3` or oldest Pending older than 15 minutes; delivery timeout `DELIVERY_UNAVAILABLE` or expired/exhausted spikes; retention sweep last run older than 48 h (missed schedule). Alert lines carry only the closed fields/counts above.
- **Verification:** log-shape tests assert exact field sets and absence of PII/secrets/raw body; MetricsPort contract-shape/idempotency tests assert factId formulas and payloads; ops/owner route tests assert shapes and C16 no-project-data; refusal tests enumerate the closed code set.
