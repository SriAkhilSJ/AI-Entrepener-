# NFR Requirements — Observability (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md` (BR2.14)
- [requirements] `inception/requirements-analysis/requirements.md` (NFR1, NFR4)
- [components] `inception/domain-design/components.md` (Foundation, Console)

## Observability requirements

U2 introduces **no new observability surface**.

| NFR ID | Requirement | Target | Verification |
|---|---|---|---|
| NFR4.1 | Reuse existing observability: redacting structured logger, append-only audit entries, `/api/health` and `/api/ready` | Existing observability inherited | Code review |
| NFR4.2 | Audit entries for permission decisions (grant/deny/expire), token deletion, cap state changes, middleware exemption events | Foundation audit writer | Integration tests |
| NFR4.3 | No new metrics, dashboards, alerts or traces; audit entries record integration-wiring outcomes without secrets | No new surface | Code review |
| NFR4.4 | Integration test failures surfaced as plain deterministic test failures; stubbed seams make outcomes reproducible | Testing posture | CI test run |

## Summary

No new metrics collection, structured logging design, distributed tracing, alerting rules, dashboards, SLI/SLO definitions or correlation ID propagation. Observability posture inherited unchanged. Audit entries cover permission decisions, token deletion, and cap state changes.