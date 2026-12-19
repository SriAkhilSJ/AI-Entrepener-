# Infrastructure Design — Monitoring (u1-loop-skeleton)

## Sources

- [nfr-design] `construction/u1-loop-skeleton/nfr-design/observability-requirements.md` (NFR4.5–NFR4.7)
- [practices] `inception/practices-discovery/team-practices.md` (post-deploy smoke checks)
- [requirements] `inception/requirements-analysis/requirements.md`

## Metrics & KPIs

| Metric | Source | Threshold | Why it matters |
|---|---|---|---|
| Console JS bundle size | CI `console-budget` | ≤ 180 KB gzipped | Existing budget preserved; U1 adds no new console code |
| p95 navigation timing | CI `console-timing` | existing gate | U1 adds no new navigation path |
| Test coverage | CI coverage | lines/statements/functions 80, branches 75 | Existing floor preserved |
| Health/readiness | `/api/health`, `/api/ready` | 200 OK with DB + storage + queue checks | Existing smoke checks |
| Backup success | GitHub Actions daily backup + missed-backup watch | daily success | Existing free-tier ops |

## Alerts

| Alert | Condition | Severity | Routes to |
|---|---|---|---|
| Missed backup | Daily backup not recorded | P2 | GitHub issue (deduped) |
| Restore drill failure | Weekly drill fails | P2 | GitHub issue (deduped) |
| Health/readiness failure | `/api/ready` check fails | P1/P2 | Escalation per ops runbook |

## SLIs / SLOs

| SLI | SLO target | Measurement window |
|---|---|---|
| Availability | Existing free-tier posture (no new SLO) | 30-day rolling |
| Error rate | Existing CI/console budgets | per build |

## Logs & Tracing

- Reuse existing redacting structured logger (no secrets/tokens) and append-only audit entries (actor, action, resource, timestamp, outcome).
- No new dashboards, alerts or traces for U1.

## Summary

No new monitoring, alerting or dashboard changes for U1. Observability posture inherited unchanged.