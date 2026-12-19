# NFR Design — Reliability (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/reliability-requirements.md` (NFR4.1–NFR4.5)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md` (BR2.5, BR2.7)

## Reliability design

U2 introduces **no new resilience pattern** and no new availability target.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR4.1 | Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore | Existing posture inherited |
| NFR4.2 | Fail-closed on unreadable cap/pause state (treated as paused); no model spend or external action on ambiguity | Runtime Ledger/PauseState read model |
| NFR4.3 | Permission requests expire gracefully (24h); expiry recorded in audit | Foundation permission subsystem |
| NFR4.4 | No live external calls in tests; stubbed seams return deterministic success/failure | Testing posture |
| NFR4.5 | Existing tests remain green; no regression of reliability-relevant suites | Testing posture |

## Summary

No circuit breakers, retry policies, failover, graceful degradation or backup strategy changes. Reliability posture inherited unchanged. Permission-mode and cap/pause state are fail-closed. Permission requests expire gracefully.