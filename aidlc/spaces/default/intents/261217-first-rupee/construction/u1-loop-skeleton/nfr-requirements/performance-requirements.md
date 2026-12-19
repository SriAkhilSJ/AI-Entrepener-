# NFR Requirements — Performance (u1-loop-skeleton)

## Sources

- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [rules] `construction/u1-loop-skeleton/functional-design/rules.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR2, NFR6)
- [tech-stack] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/technology-stack.md`

## Performance requirements

U1 adds **no new runtime path**. It is integration wiring and contract tests with stubbed external seams; performance targets are inherited from the existing repo posture and CI gates.

| ID | Requirement | Target / threshold | Source |
|---|---|---|---|
| NFR3.1 | U1 introduces no new model/provider call; any stubbed seam returns deterministically without latency variance. | No additional latency budget; stubbed seam p95 ≤ 5 ms in tests | NFR2, testing posture |
| NFR3.2 | U1 does not alter the existing console rendering or navigation; console JS budget remains ≤ 180 KB gzipped First Load JS. | `console-budget` gate passes (≤180 KB) | NFR3, existing CI |
| NFR3.3 | U1 does not alter existing navigation timing; p95 navigation gate remains green. | `console-timing` gate passes (p95 after warm-up) | NFR3, existing CI |
| NFR3.4 | Integration tests run without manual setup beyond documented prerequisites (PGlite fixtures, stubbed seams). | Test suite runs in CI without external services | Testing posture |
| NFR3.5 | No new database queries or migrations are introduced by U1. | Zero new SQL migrations/tables | NFR2, no persistent entities |

## Summary

Performance posture is inherited unchanged. U1's only performance-relevant work is keeping integration tests fast and deterministic and not regressing the existing console budget/timing gates.