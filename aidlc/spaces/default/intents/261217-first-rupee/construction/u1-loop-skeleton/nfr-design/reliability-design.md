# NFR Design — Reliability (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/reliability-requirements.md` (NFR2.1–NFR2.4)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [rules] `construction/u1-loop-skeleton/functional-design/rules.md` (BR1.4)

## Reliability design

U1 introduces **no new resilience pattern** and no new availability target.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR2.1 | Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore. | Existing posture inherited. |
| NFR2.2 | Fail-closed on unreadable cap/pause state (treated as paused); no model spend or external action on ambiguity. | Runtime Ledger/PauseState read model. |
| NFR2.3 | No live external calls in tests; stubbed seams return deterministic success/failure. | Testing posture. |
| NFR2.4 | Existing tests remain green; no regression of reliability-relevant suites. | Testing posture. |

## Summary

No circuit breakers, retry policies, failover, graceful degradation or backup strategy changes. Reliability posture inherited unchanged.