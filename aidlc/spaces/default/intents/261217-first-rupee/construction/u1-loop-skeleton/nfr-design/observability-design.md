# NFR Design — Observability (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/observability-requirements.md` (NFR4.5–NFR4.7)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`

## Observability design

U1 introduces **no new observability surface**.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR4.5 | Reuse existing observability: redacting structured logger, append-only audit entries, `/api/health` and `/api/ready` checks, CI console timing/budget. | Existing observability inherited. |
| NFR4.6 | No new metrics, dashboards, alerts or traces; audit entries record integration-wiring outcomes without secrets. | No new surface. |
| NFR4.7 | Integration test failures surfaced as plain deterministic test failures; stubbed seams make outcomes reproducible. | Testing posture. |

## Summary

No new metrics collection, structured logging design, distributed tracing, alerting rules, dashboards, SLI/SLO definitions or correlation ID propagation. Observability posture inherited unchanged.