# Performance Requirements — U6 Commerce

Derived from `functional-design/functional-spec.md`, `rules.md`, and contracts C6/C7/C9/C11/C12/C14.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR29.1 | Public listing preview/read | p95 <= 300 ms, includes price, what buyer receives, checkout link | timing test with PGlite fixture |
| NFR29.2 | Checkout request (authorization + intent + provider call excluded) | p95 <= 500 ms excluding provider; C11 createCheckout timeout 30 s | timing test with stubbed PaymentClient |
| NFR29.3 | Payment webhook acknowledgement | p95 <= 500 ms after raw signature verification, including WebhookEvent/domain/outbox local inserts; no provider network call and no C7 recordFact call inside the webhook (fact delivered asynchronously by outbox drain per NFR32.9); duplicate replay no-op; signature/body/unknown-ref refusals fast-fail | timing test |
| NFR29.4 | `/go/<token>` redirect | p95 <= 300 ms including ClickOut + Pending outbox row insert; 302 response within same request; C7 recordFact excluded (async drain per NFR32.9) | timing test |
| NFR29.5 | Delivery link check/download | p95 <= 300 ms excluding file bytes; MediaStore deliveryLink timeout 60 s and on timeout/error returns HTTP 503 DELIVERY_UNAVAILABLE with no state/count mutation per NFR32.4 | timing test with stub storage and timeout stub |
| NFR29.6 | Commission CSV/report import | 10,000 rows imported/validated/deduped within 10 s including domain + outbox inserts; streaming/chunked transaction <= 500 rows per transaction; C7 recordFact excluded (async drain per NFR32.9) | import timing test with stubbed MetricsPort |
| NFR29.7 | Refund request/provider call and reconciliation | refund request p95 <= 500 ms excluding provider; C11 refund timeout 30 s; signed refund webhook reconciliation <= 500 ms with no provider call; scheduled `PaymentClient.getRefund(projectId, refundRef)` lookup timeout 30 s per call in a batch of <= 100 Processing refunds, provider call excluded from request budget | timing test with stubbed PaymentClient |
| NFR29.8 | C7 outbox drain throughput | one tick drains <= 200 Pending facts within 5 s against a stubbed C7 MetricsPort (5 s call timeout); failed rows scheduled nextAttemptAt and never block other rows | drain timing/failure-isolation test |
