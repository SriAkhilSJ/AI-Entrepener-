# Scalability Requirements — U6 Commerce

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR30.1 | Offer/listing volume | up to 1,000 listings/offers per project; unique listing id/index by project state updatedAt; cursor pagination max 50/page, no OFFSET scan | 1,000-row fixture test |
| NFR30.2 | Click volume | up to 100,000 ClickOut rows per project; indexed by (project_id, occurred_at desc) and (project_id, link_id, occurred_at); no PII columns slowing scans | bulk fixture test |
| NFR30.3 | Sales/refunds/deliveries | up to 10,000 sales, 10,000 deliveries and 10,000 refunds per project; unique provider ids indexes; cursor listing | fixture test |
| NFR30.4 | Checkout/webhook dedupe | unique (provider, providerRef) Checkout and (projectId, providerEventId) WebhookEvent make webhook lookup O(1) index probe; 100,000 webhook events do not breach ack target | 100k-event fixture test with index plan |
| NFR30.5 | Commission import | 10,000 rows per report handled in chunks <= 500 rows/tx; (projectId, rowRef) dedupe index | import fixture test |
| NFR30.6 | Buyers/data requests | up to 1,000 buyers and 1,000 DataRequests per project; project-scoped indexes; export/deletion bounded by subject/request | fixture test |
| NFR30.7 | Delivery/refund counters | integer counters with CHECK constraints (downloadCount <= maxDownloads, refundedMinor <= amountMinor) atomic updates; no unbounded JSON arrays | constraint/concurrency fixture tests |
| NFR30.8 | Outbox and retention queries | unique factId index; partial/indexed (state, nextAttemptAt) for batch <= 200 drain; project-scoped createdAt/updatedAt indexes for bounded retention batches <= 500 per dataType; 100,000 outbox rows do not exceed drain target | 100k-row fixture/index-plan test |
