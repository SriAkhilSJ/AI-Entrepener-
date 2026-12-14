# Performance Design — U3 Brain

Derived from `nfr-requirements/performance-requirements.md` and `functional-design/functional-spec.md`.

- **One run, ≤ 8 searches (NFR12.4):** ResearchDesk batches the queries per section (problems, demand, competitors, trends, gaps) — one search call per section plus up to three follow-ups for the weakest section, capped at 8; a cap hit ends the run with `Incomplete` rather than looping.
- **Hashing for duplicate claims:** claims are normalised (lowercase, trimmed) and compared by hash so a repeated search result does not add a second claim or a second source row.
- **The answer path (NFR11.3):** at most 3 reports (newest first, by the `(projectId, createdAt)` index), the latest `Strategy`, and one `readMetrics` call — three reads, one model call, one grounding pass.
- **The grounding check (NFR11.5):** a pure synchronous pass over the answer tokens; it does no I/O and finishes well under 50 ms.
