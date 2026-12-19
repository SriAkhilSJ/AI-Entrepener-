# NFR Requirements — Observability (u1-loop-skeleton)

## Sources

- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR4, FR8.1)
- [components] `inception/domain-design/components.md` (Foundation, Console, Operations)

## Observability requirements

| ID | Requirement | Source |
|---|---|---|
| NFR4.5 | Reuse existing observability: redacting structured logger, append-only audit entries (actor, action, resource, timestamp, outcome, no secrets), `/api/health` and `/api/ready` checks, CI console timing/budget. | NFR4, FR8.1 |
| NFR4.6 | U1 adds no new metrics, dashboards, alerts or traces; audit entries record integration-wiring outcomes without secrets. | NFR4, AC1.5.12/AC1.5.14 |
| NFR4.7 | Integration test failures are surfaced as plain, deterministic test failures (no silent passes); stubbed seams make outcomes reproducible. | Testing posture |

## Summary

Observability posture is inherited unchanged. U1 adds no new monitoring surface or alerting requirement.