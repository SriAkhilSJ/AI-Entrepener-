# Scalability Requirements — U5 Instagram

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR24.1 | Insight snapshots per project | up to 10,000 stored; indexed by (projectId, level, fetchedAt) and unique dedupeKey; reads bounded by window | 10,000-row fixture test with index query plan |
| NFR24.2 | Publications and DM messages per project | up to 5,000 each; unique project-scoped operationRef; list by (projectId, state, updatedAt) with cursor pagination, max 50 per page, no OFFSET scan | pagination fixture test |
| NFR24.3 | Webhook dedupe | unique (projectId, field providerEventId) lookup is O(1) index probe; 10,000 stored events do not slow acknowledgement beyond target | 10,000-event fixture test |
| NFR24.4 | Conversations and comments per project | up to 1,000 conversations (unique project participantRef) and 10,000 comments (unique project providerCommentId); indexed by project and receivedAt | fixture test |
| NFR24.5 | Portfolio concurrency | 4 projects can drain up to 50 queued content/DM publish jobs without cross-project interference; `POST /api/tick` drains at most 20 queued jobs per tick or 20 s, whichever comes first, leaving the rest for the next tick | multi-project fixture test and tick batch-bound test |
| NFR24.6 | Insight metric payload | metrics map bounded to the known integer metric keys; no unbounded JSON accepted | schema validation test |
