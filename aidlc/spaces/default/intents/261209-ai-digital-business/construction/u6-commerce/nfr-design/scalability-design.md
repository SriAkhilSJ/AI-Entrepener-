# Scalability Design — U6 Commerce

Derived from `nfr-requirements/scalability-requirements.md` (NFR30.1–30.8) and tech-stack decisions NFR34.3/NFR34.8.

## Deployment shape

- One Next.js deployable + one Postgres database on the free host tier; no Redis, no separate queue, no object store. Scheduled work uses the existing U2 job runner/tick with bounded batches. U6 scales vertically with the shared database and stays stateless in process boundaries (no in-memory authoritative state; every idempotency key is a unique database index).
- All owner list queries use cursor pagination (max 50 rows per page) ordered by indexed `(project_id, updated_at/created_at, id)`; no OFFSET scans.

## Data volumes, indexes and batch bounds

- **Offers/listings (NFR30.1, up to 1,000/project):** unique `listing_id`, `(project_id, state, updated_at)` and `(project_id, offer_id)` indexes; public listing lookup by unique id/checkout token; cursor list.
- **Clicks (NFR30.2, up to 100,000/project):** `ClickOut` stores no raw IP/user-agent/PII; indexes `(project_id, occurred_at desc)`, `(project_id, link_id, occurred_at)`; bulk fixture test verifies list/aggregate plans; count queries bounded by project + time range.
- **Sales/refunds/deliveries (NFR30.3, up to 10,000 each/project):** unique `sale_id`, `checkout_id`, `(provider, provider_payment_id)`, `refund_id`, `(provider, provider_refund_id)`, `delivery_id`, `sale_id` delivery; cursor lists by `(project_id, created_at/updated_at)`.
- **Checkout/webhook dedupe (NFR30.4, 100,000 webhook events/project):** unique `(provider, provider_ref)` Checkout index for O(1) webhook resolution; unique `(project_id, provider_event_id)` WebhookEvent index with `ON CONFLICT DO NOTHING`; a 100,000-row fixture proves the index plan and ack target.
- **Commission import (NFR30.5, 10,000 rows/report):** streaming parse, <= 500 rows per transaction, `(project_id, row_ref)` dedupe index; import time measured with stub C7.
- **Buyers/data requests (NFR30.6, up to 1,000 each/project):** project-scoped `buyer_id`/`request_id` and `(project_id, subject_ref)` indexes; export/deletion scans bounded by subject/request.
- **Counters (NFR30.7):** integer `download_count`/`max_downloads` and `amount_minor`/`refunded_minor` with CHECK constraints (`download_count <= max_downloads`, `refunded_minor <= amount_minor`) updated atomically; no unbounded JSON arrays on hot paths; concurrency tests assert no over-download/over-refund.
- **Outbox and retention (NFR30.8):** `commerce_fact_outbox` has unique `fact_id` and indexed `(state, next_attempt_at)` for batch <= 200 drain; retention queries use project-scoped `(project_id, created_at)`/`updated_at` indexes with batch <= 500 per dataType; 100,000 outbox rows still satisfy the drain target with the index plan (drain only touches Pending rows due now).
- **Bounded maintenance jobs:** `commerce_fact_drain` <= 200 facts/tick, `commerce_refund_reconcile` <= 100 refunds/tick, `commerce_retention_sweep` <= 500 rows per dataType per project/run at most once per 24 h; each job records only the ids/counts defined in NFR33 and never loads unbounded result sets into memory.
