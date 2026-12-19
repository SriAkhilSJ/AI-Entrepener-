# Infrastructure Design — Monitoring (u2-foundation-security-console)

## Sources

- [nfr-design] `construction/u2-foundation-security-console/nfr-design/observability-requirements.md` (NFR4.1–NFR4.4)
- [practices] `inception/practices-discovery/team-practices.md` (post-deploy smoke checks)
- [requirements] `inception/requirements-analysis/requirements.md`

## Metrics & KPIs

| Metric | Source | Threshold | Why it matters |
|---|---|---|---|
| Console JS bundle size | CI `console-budget` | ≤ 180 KB gzipped | Existing budget preserved; U2 adds console screens but no new bundle |
| p95 navigation timing | CI `console-timing` | existing gate | U2 adds no new navigation path |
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
- Audit entries for permission decisions (grant/deny/expire), token deletion, cap state changes, middleware exemption events.
- No new dashboards, alerts or traces for U2.

## Summary

No new monitoring, alerting or dashboard changes for U2. Observability posture inherited unchanged. Audit entries cover permission decisions, token deletion, and cap state changes.