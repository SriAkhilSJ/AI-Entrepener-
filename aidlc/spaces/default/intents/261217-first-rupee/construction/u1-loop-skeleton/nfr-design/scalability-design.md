# NFR Design — Scalability (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/scalability-requirements.md` (NFR2.6–NFR2.8)
- [components] `inception/domain-design/components.md` (Foundation, Runtime)

## Scalability design

U1 introduces **no new scalability pattern** and no change to scaling strategy.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR2.6 | No new load/capacity targets; single owner, single monolith deployable, single PGlite/Postgres handle; no new persistent data. | Existing monolith/DB handle and job runner. |
| NFR2.7 | Reuse existing database handle and job runner; no new schema, migrations or tables. | No new persistent entities in U1. |
| NFR2.8 | Integration tests use in-memory fixtures and stubbed seams; no scaling of external calls. | Testing posture. |

## Summary

No horizontal/vertical scaling, data partitioning, queue-based decoupling or stateless design changes. Scalability posture inherited unchanged.