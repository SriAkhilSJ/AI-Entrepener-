# Performance Requirements — U5 Instagram

Derived from `functional-design/functional-spec.md`, `rules.md`, `inception/requirements-analysis/requirements.md` (FR6, FR7.8, NFR3, NFR8) and contracts C10/C12.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR23.1 | Publish enqueue and authorization request | p95 <= 300 ms excluding the network call, with stubbed InstagramClient | timing test with PGlite fixture |
| NFR23.2 | Instagram publish and DM calls are bounded and async from the owner request | visible status accepted within 60 s; each Instagram call times out at 30 s; retries happen through the job runner, never blocking an HTTP request | async job + timeout test with stubbed client (NFR3) |
| NFR23.3 | Webhook acknowledgement | p95 <= 500 ms after raw-body signature verification; no Instagram network read on the webhook path; duplicate replay returns 200 immediately | timing test with seeded WebhookEvent |
| NFR23.4 | Insight pull | one `fetchInsights(projectId, since)` call completes within 5 s with a stubbed client; results are stored in transactions of at most 500 InsightSnapshot rows each (larger pulls are chunked, never one unbounded transaction) | timing and chunk-bound test |
| NFR23.5 | DM send enqueue and window check | p95 <= 300 ms before the network call; network timeout 30 s | timing test with stubbed client |
| NFR23.6 | Owner-facing connection banner state query | p95 <= 200 ms for one project | timing test |
