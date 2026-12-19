# NFR Requirements — Reliability (u1-loop-skeleton)

## Sources

- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [rules] `construction/u1-loop-skeleton/functional-design/rules.md` (BR1.4)
- [requirements] `inception/requirements-analysis/requirements.md` (NFR2, NFR4, FR8.1, FR8.2)

## Reliability requirements

| ID | Requirement | Source |
|---|---|---|
| NFR2.1 | Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore; U1 adds no new availability target or disaster-recovery requirement. | NFR4 |
| NFR2.2 | Fail-closed on unreadable cap/pause state (treated as paused) and on rule-engine error; no model spend or external action on ambiguity. | NFR2, NFR4, AC5.4.4–AC5.4.6, AC8.2.3 |
| NFR2.3 | No live external calls in tests; stubbed seams return deterministic success/failure so integration tests do not depend on external availability. | Testing posture |
| NFR2.4 | Existing tests remain green; no regression of the reliability-relevant suites (approval boundary, publish step, money path). | Testing posture |

## Summary

Reliability posture is inherited unchanged. U1 adds no new availability target, backup/restore change or fault-tolerance requirement.