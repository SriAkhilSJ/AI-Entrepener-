# NFR Requirements — Reliability (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md` (BR2.5, BR2.7)
- [requirements] `inception/requirements-analysis/requirements.md` (NFR2, NFR4)
- [components] `inception/domain-design/components.md` (Foundation, Runtime)

## Reliability requirements

U2 introduces **no new resilience pattern** and no new availability target.

| NFR ID | Requirement | Target | Verification |
|---|---|---|---|
| NFR2.1 | Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore | Existing posture inherited | Code review |
| NFR2.2 | Fail-closed on unreadable cap/pause state (treated as paused); no model spend or external action on ambiguity | Runtime Ledger/PauseState read model | Unit tests |
| NFR2.3 | Permission requests expire gracefully (24h); expiry recorded in audit | Foundation permission subsystem | Unit tests |
| NFR2.4 | No live external calls in tests; stubbed seams return deterministic success/failure | Testing posture | CI test run |
| NFR2.5 | Existing tests remain green; no regression of reliability-relevant suites | Testing posture | CI test run |

## Summary

No circuit breakers, retry policies, failover, graceful degradation or backup strategy changes. Reliability posture inherited unchanged. Permission-mode and cap/pause state are fail-closed.