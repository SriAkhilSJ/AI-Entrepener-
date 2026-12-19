# NFR Design — Scalability (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/scalability-requirements.md` (NFR2.1–NFR2.4)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md` (Foundation, Runtime)

## Scalability design

U2 introduces **no new scalability pattern** and no change to scaling strategy.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR2.1 | No new load/capacity targets; single owner, single monolith deployable, single PGlite/Postgres handle | Existing monolith/DB handle |
| NFR2.2 | Reuse existing database handle and job runner; no new schema beyond permission-mode entities | No new infrastructure |
| NFR2.3 | Permission-mode reads are O(1) lookups; no N+1 queries | Indexed DB reads |
| NFR2.4 | Integration tests use in-memory fixtures and stubbed seams | Testing posture |

## Summary

No horizontal/vertical scaling, data partitioning, queue-based decoupling or stateless design changes. Scalability posture inherited unchanged.