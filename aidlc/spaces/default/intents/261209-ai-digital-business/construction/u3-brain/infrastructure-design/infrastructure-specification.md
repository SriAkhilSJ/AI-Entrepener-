# Infrastructure Specification — U3 Brain

Derived from `nfr-design/performance-design.md`, `security-design.md`, `scalability-design.md`, `reliability-design.md`, `observability-design.md`, `logical-components.md`, `functional-design/functional-spec.md`, `inception/domain-design/components.md` (ResearchDesk, Brain) and `inception/contract-design/contract-summary.md` (C4, C7, C8).

## What U3 adds to the deployment

- **No new service, no new host, no new storage.** U3 runs inside the same Next.js deployable on the free host, against the same Postgres.
- **One additive migration** `drizzle/0008_u3_brain.sql` for seven tables: `research_report`, `opportunity`, `affiliate_candidate`, `source`, `strategy`, `creative_brief`, `decision_record`, indexes on `(project_id, created_at desc)` and `(project_id, report_id)`.
- **Search** goes through U2's ProviderHub, whose search capability points at the configured SearXNG or DuckDuckGo provider. No separate crawler, no browser, no outbound fetch from U3.
- **Environment:** none new. The search endpoint lives in U2's provider config; keys stay in U1's secret store.

## Failure and recovery

- A model or search outage surfaces as a typed ProviderHub error; the report is left `Incomplete` with the reason, never half-filled.
- A crash mid-run leaves the report in `Running`; a rerun starts a new report and the stale one is marked `Incomplete` after 1 hour.
- A database outage returns `StoreUnavailable`; nothing partial is written.

## Cost

No paid service. Model and search spend is bounded by U2's Ledger; U3's search plan caps a run at 8 search calls.
