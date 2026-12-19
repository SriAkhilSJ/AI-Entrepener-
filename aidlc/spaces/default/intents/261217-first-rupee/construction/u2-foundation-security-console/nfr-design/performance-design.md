# NFR Design — Performance (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/performance-requirements.md` (NFR3.1–NFR3.7)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [contracts] `inception/contract-design/contract-summary.md`

## Performance design

U2 introduces **no new runtime path** and no new performance optimization. It reuses the existing performance posture and CI gates.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR3.1 | No new model/provider calls; U2 has no external provider calls | Auth and permission checks are in-process lookups |
| NFR3.2 | Console JS budget ≤ 180 KB gzipped preserved | Existing `console-budget` gate; U2 adds console screens but no new bundle |
| NFR3.3 | p95 navigation timing gate preserved | Existing `console-timing` gate; U2 adds no new navigation path |
| NFR3.4 | Integration tests run via PGlite fixtures without manual setup | Existing test posture |
| NFR3.5 | No new database queries beyond permission-mode entities | Existing query patterns |
| NFR3.6 | Auth checks and permission-mode reads are synchronous in-process lookups (< 1ms) | No external calls; direct DB reads |
| NFR3.7 | Session validation is O(1) lookup (< 5ms) | Indexed session store lookup |

## Summary

No caching, pooling, async processing, CDN or lazy-loading changes. Performance posture is inherited unchanged. Auth and permission checks are synchronous in-process lookups.