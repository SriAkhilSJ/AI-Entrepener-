# Performance Requirements — U4 Content

Derived from `functional-design/functional-spec.md`, `rules.md` and `inception/requirements-analysis/requirements.md` (FR5, FR10.2, FR10.6).

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR17.1 | Create a content plan/item | p95 <= 300 ms | timing test with PGlite fixture |
| NFR17.2 | Local render of one reel or carousel runs asynchronously with visible status | accepted within 60 s; completes within 120 s on the free tier; no blocking HTTP request | async job test with stubbed renderer |
| NFR17.3 | Quality evaluation before review | p95 <= 10 s with stubbed ProviderHub evaluation | timing test |
| NFR17.4 | Cross-project approval queue for 4 projects and 50 items | p95 <= 500 ms | timing fixture test |
| NFR17.5 | Approve, reject, edit and authorize operations | p95 <= 200 ms | timing test |
| NFR17.6 | Canonical contentHash recompute for a payload up to 100 KB | <= 10 ms | unit timing test |
