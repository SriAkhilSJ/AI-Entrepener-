# Scalability Design — U3 Brain

Derived from `nfr-requirements/scalability-requirements.md`.

- `research_report(project_id, created_at desc)` and `source(project_id, report_id)` indexes; a report's sections are JSON arrays on the row, not a table per claim.
- An answer reads `LIMIT 3` reports, the latest strategy by `created_at desc`, and one metrics call — fixed cost as history grows.
- Search budget is enforced in code, not by hope: the research runner holds a counter and stops at 8 calls (NFR12.4).
- No vector store; a niche's research is small enough to read whole.
