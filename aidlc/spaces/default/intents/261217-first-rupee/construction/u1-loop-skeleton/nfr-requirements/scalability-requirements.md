# NFR Requirements — Scalability (u1-loop-skeleton)

## Sources

- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR2, NFR6)
- [components] `inception/domain-design/components.md` (Foundation, Runtime, Console)

## Scalability requirements

| ID | Requirement | Source |
|---|---|---|
| NFR2.6 | No new load or capacity targets: single owner, single monolith deployable, single PGlite/Postgres handle; U1 introduces no new persistent data or scaling strategy. | NFR2, FR1.1 |
| NFR2.7 | Reuse the existing database handle and job runner; no new schema, migrations or tables. | NFR2, no persistent entities in U1 |
| NFR2.8 | Integration tests use in-memory fixtures and stubbed seams; no scaling of external calls. | Testing posture |

## Summary

Scalability posture is inherited unchanged. U1 adds no new load, capacity, data growth or concurrency requirement.