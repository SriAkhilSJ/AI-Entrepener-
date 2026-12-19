# NFR Requirements — Performance (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR3, NFR6)
- [technology-stack] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/technology-stack.md`

## Performance requirements

U2 introduces **no new runtime path** and no new performance optimization. It reuses the existing performance posture and CI gates.

| NFR ID | Requirement | Target | Verification |
|---|---|---|---|
| NFR3.1 | U2 introduces no new model/provider calls | No live provider calls in U2 code paths | Code review + no-live guard |
| NFR3.2 | Console JS budget ≤ 180 KB gzipped First Load JS preserved | ≤ 180 KB | `console-budget` gate |
| NFR3.3 | p95 navigation timing gate preserved | Existing gate | `console-timing` gate |
| NFR3.4 | Integration tests run without manual setup | PGlite fixtures + stubbed seams | CI test run |
| NFR3.5 | No new database queries or migrations beyond permission-mode entities | Existing query patterns | Code review |
| NFR3.6 | Auth checks and permission-mode reads are synchronous in-process lookups | < 1ms per check | Unit tests |
| NFR3.7 | Session validation is O(1) lookup | < 5ms per validation | Unit tests |

## Summary

No caching, pooling, async processing, CDN or lazy-loading changes. Performance posture is inherited unchanged. Auth and permission checks are synchronous in-process lookups with no external calls.