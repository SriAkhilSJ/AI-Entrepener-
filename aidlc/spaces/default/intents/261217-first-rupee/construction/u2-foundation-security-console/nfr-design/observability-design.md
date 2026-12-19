# NFR Design — Observability (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/observability-requirements.md` (NFR4.1–NFR4.4)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md` (BR2.14)

## Observability design

U2 introduces **no new observability surface**.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR4.1 | Reuse existing observability: redacting structured logger, append-only audit, `/api/health` and `/api/ready` | Existing observability inherited |
| NFR4.2 | Audit entries for permission decisions (grant/deny/expire), token deletion, cap state changes, middleware exemption events | Foundation audit writer |
| NFR4.3 | No new metrics, dashboards, alerts or traces; audit entries record integration-wiring outcomes without secrets | No new surface |
| NFR4.4 | Integration test failures surfaced as plain deterministic test failures; stubbed seams make outcomes reproducible | Testing posture |

## Summary

No new metrics collection, structured logging design, distributed tracing, alerting rules, dashboards, SLI/SLO definitions or correlation ID propagation. Observability posture inherited unchanged. Audit entries cover permission decisions, token deletion, and cap state changes.