# Scalability Design — U5 Instagram

Derived from `nfr-requirements/scalability-requirements.md`.

- **Partition by project:** every U5 table carries `project_id` and every query filters on it; no cross-project scans. The deployable is one Next.js app on free hosting with a single Postgres pool (`max: 4`) — capacity is sized for one owner's portfolio of 4 projects, not multi-tenant scale.
- **Insight volume (NFR24.1):** `InsightSnapshot` indexed by `(project_id, level, fetched_at desc)` plus unique `dedupe_key`; 10,000 rows per project verified by fixture and index query plan. Pull results are chunked at <= 500 rows per transaction (NFR23.4).
- **Publications/DM volume (NFR24.2):** up to 5,000 publications and 5,000 DM messages per project; project-scoped unique `operation_ref` (DM `provider_message_id` too); lists use `(project_id, state, updated_at)` keyset cursor max 50/page.
- **Webhook dedupe (NFR24.3):** unique `(project_id, provider_event_id)` on `webhook_event`; indexed O(1) probe keeps acknowledgement bounded even with 10,000 stored events; replay returns 200 no-op.
- **Conversations/comments (NFR24.4):** up to 1,000 conversations per project (`participant_ref` unique per project) and 10,000 comments (`provider_comment_id` unique per project); indexed `(project_id, received_at desc)`.
- **Bounded concurrency (NFR24.5):** 4 projects up to 50 queued publish/DM jobs drain via U2 job runner; `POST /api/tick` drains at most 20 U5 jobs or 20 s per tick, then yields. Job claim uses the existing U2 claim/lease semantics; no unbounded in-request fan-out.
- **Bounded metric payload (NFR24.6):** `metrics` JSON in InsightSnapshot accepts only known integer keys (`reach`, `impressions`, `saves`, `likes`, `comments`, `shares`, `plays`, `linkClicks`), non-negative; unknown keys or unbounded maps are rejected by Zod schema.
- **Storage and jobs (NFR28.3):** storage is the same Postgres via Drizzle with a U5 migration; tests run on PGlite; scheduled publish/reconciliation/insight jobs run through the existing U2 job runner and `POST /api/tick` drain. No separate queue or object store; no autoscaling or paid infrastructure.
