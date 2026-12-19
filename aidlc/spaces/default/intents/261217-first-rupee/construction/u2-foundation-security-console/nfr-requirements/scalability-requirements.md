# NFR Requirements — Scalability (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR2)
- [components] `inception/domain-design/components.md` (Foundation, Runtime)

## Scalability requirements

U2 introduces **no new scalability pattern** and no change to scaling strategy.

| NFR ID | Requirement | Target | Verification |
|---|---|---|---|
| NFR5.1 | No new load/capacity targets; single owner, single monolith deployable, single PGlite/Postgres handle | Existing monolith/DB handle | Code review |
| NFR5.2 | Reuse existing database handle and job runner; no new schema beyond permission-mode entities | No new infrastructure | Code review |
| NFR5.3 | Permission-mode reads are O(1) lookups; no N+1 queries | < 1ms per check | Unit tests |
| NFR5.4 | Integration tests use in-memory fixtures and stubbed seams; no scaling of external calls | Testing posture | CI test run |

## Summary

No horizontal/vertical scaling, data partitioning, queue-based decoupling or stateless design changes. Scalability posture inherited unchanged.