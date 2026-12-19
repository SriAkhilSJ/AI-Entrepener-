# NFR Requirements — Questions (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR1–NFR7)
- [contracts] `inception/contract-design/contract-summary.md`

## Q1. [Architect] What performance targets should U2 set?

- A. Reuse existing performance posture: console JS budget ≤180 KB gzipped, p95 navigation gate, existing query patterns. No new runtime path or live provider calls in U2. Auth checks and permission-mode reads are synchronous in-process lookups.
- B. Add new performance targets for U2-specific operations.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing performance posture: console JS budget <=180 KB gzipped, p95 navigation gate, existing query patterns. No new runtime path or live provider calls in U2. Auth checks and permission-mode reads are synchronous in-process lookups. (2026-12-18)

## Q2. [Architect] What security requirements should U2 inherit/add?

- A. Reuse existing security boundaries: owner session + same-origin for console writes, provider signature for webhooks, dedicated scheduler credential for ticks, secret redaction, fail-closed cap/pause. No new authentication/authorization/encryption controls beyond what U2's functional design specifies (permission modes, token deletion, middleware exemption).
- B. Add new security controls specific to U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing security boundaries: owner session + same-origin for console writes, provider signature for webhooks, dedicated scheduler credential for ticks, secret redaction, fail-closed cap/pause. No new authentication/authorization/encryption controls beyond what U2's functional design specifies. (2026-12-18)

## Q3. [Architect] What scalability targets should U2 set?

- A. No new scalability targets: single owner, single monolith deployable, single PGlite/Postgres handle. No new persistent data beyond permission-mode entities. Reuse existing DB handle and job runner.
- B. Add new scaling patterns for U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. No new scalability targets: single owner, single monolith deployable, single PGlite/Postgres handle. No new persistent data beyond permission-mode entities. Reuse existing DB handle and job runner. (2026-12-18)

## Q4. [Architect] What reliability targets should U2 set?

- A. Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore, fail-closed cap/pause. No new SLO/availability target. Permission requests expire gracefully (24h).
- B. Add new availability/SLO targets for U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore, fail-closed cap/pause. No new SLO/availability target. Permission requests expire gracefully (24h). (2026-12-18)

## Q5. [Architect] What observability requirements should U2 set?

- A. Reuse existing observability: redacting structured logger, append-only audit entries, /api/health and /api/ready, CI console timing/budget. Audit entries for permission decisions, token deletion, cap state changes. No new metrics/dashboards/alerts.
- B. Add new observability controls for U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing observability: redacting structured logger, append-only audit entries, /api/health and /api/ready, CI console timing/budget. Audit entries for permission decisions, token deletion, cap state changes. No new metrics/dashboards/alerts. (2026-12-18)

## Consolidated Summary Confirmation

- Q1 A — Reuse existing performance posture; no new runtime path or live provider calls.
- Q2 A — Reuse existing security boundaries; no new auth/encryption controls beyond functional design.
- Q3 A — No new scalability targets; single owner/monolith/DB handle.
- Q4 A — Reuse existing reliability posture; no new SLO/availability target.
- Q5 A — Reuse existing observability; audit entries for permission/cap/token events.

- Looks correct
- Request changes

[Answer]: Looks correct