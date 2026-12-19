# NFR Design — Performance (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/performance-requirements.md` (NFR3.1–NFR3.5)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [contracts] `inception/contract-design/contract-summary.md`

## Performance design

U1 introduces **no new runtime path** and no new performance optimization. It reuses the existing performance posture and CI gates.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR3.1 | No new model/provider calls; external seams (model, Instagram, Razorpay, scheduler) are stubbed in tests. | Stubbed seams return deterministically; no latency variance or live calls. |
| NFR3.2 | Console JS budget ≤ 180 KB gzipped First Load JS preserved. | Existing `console-budget` gate; U1 adds no new console route or bundle. |
| NFR3.3 | p95 navigation timing gate preserved. | Existing `console-timing` gate; U1 adds no new navigation path. |
| NFR3.4 | Integration tests run via PGlite fixtures and stubbed seams without manual setup. | Existing test posture; no external service dependency. |
| NFR3.5 | No new database queries or migrations. | Zero new SQL; no new persistent entities in U1. |

## Summary

No caching, pooling, async processing, CDN or lazy-loading changes. Performance posture is inherited unchanged.