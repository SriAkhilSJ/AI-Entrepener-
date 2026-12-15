# Performance Requirements — U6 Commerce

Derived from `functional-design/functional-spec.md`, `rules.md`, and contracts C6/C7/C9/C11/C12/C14.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR29.1 | Public listing preview/read | p95 <= 300 ms, includes price, what buyer receives, checkout link | timing test with PGlite fixture |
| NFR29.2 | Checkout request (authorization + intent + provider call excluded) | p95 <= 500 ms excluding provider; C11 createCheckout timeout 30 s | timing test with stubbed PaymentClient |
| NFR29.3 | Payment webhook acknowledgement | p95 <= 500 ms after raw signature verification; no provider network call in webhook; duplicate replay no-op | timing test |
| NFR29.4 | `/go/<token>` redirect | p95 <= 300 ms including click insert; response redirect within same request | timing test |
| NFR29.5 | Delivery link check/download | p95 <= 300 ms excluding file bytes; MediaStore deliveryLink timeout 60 s | timing test with stub storage |
| NFR29.6 | Commission CSV/report import | 10,000 rows imported/validated/deduped within 10 s; streaming/chunked transaction <= 500 rows per transaction | import timing test |
| NFR29.7 | Refund request/provider call | p95 <= 500 ms excluding provider; C11 refund timeout 30 s; webhook/result reconciliation <= 500 ms | timing test with stubbed PaymentClient |
