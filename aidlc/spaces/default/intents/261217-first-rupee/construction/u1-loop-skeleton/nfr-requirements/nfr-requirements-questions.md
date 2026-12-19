# NFR Requirements — Questions (u1-loop-skeleton)

## Sources

- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [rules] `construction/u1-loop-skeleton/functional-design/rules.md`
- [requirements] `inception/requirements-analysis/requirements.md` (NFR1–NFR7)
- [components] `inception/domain-design/components.md`
- [contracts] `inception/contract-design/contract-summary.md`
- [tech-stack] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/technology-stack.md`

## Q1. [Architect] What performance targets apply to the skeleton unit?

- A. No new performance targets: U1 is integration wiring/contract tests with stubbed external seams; reuse existing repo budgets (console JS budget ≤180 KB gzipped, p95 navigation timing gate) and existing CI performance checks; no added runtime path or live provider calls.
- B. Define new latency/throughput budgets for U1's integration path.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. No new performance targets: U1 is integration wiring/contract tests with stubbed external seams; reuse existing repo budgets (console JS budget ≤180 KB gzipped, p95 navigation timing gate) and existing CI performance checks; no added runtime path or live provider calls. (2026-12-18T14:50:00Z)

## Q2. [Architect] What security requirements apply to the skeleton unit?

- A. Reuse existing security boundaries: owner session, same-origin for console writes, provider signature for webhooks, dedicated scheduler credential for ticks, secret redaction, no secrets in logs/audit, unreadable cap/pause state treated as paused (fail closed); no new security surface in U1.
- B. Add new security controls specific to U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing security boundaries: owner session, same-origin for console writes, provider signature for webhooks, dedicated scheduler credential for ticks, secret redaction, no secrets in logs/audit, unreadable cap/pause state treated as paused (fail closed); no new security surface in U1. (2026-12-18T14:50:00Z)

## Q3. [Architect] What scalability requirements apply to the skeleton unit?

- A. No new scalability targets: single owner, single monolith deployable, single PGlite/Postgres handle, no new persistent data; reuse existing DB handle and job runner; no scaling strategy change.
- B. Define new load/capacity targets for U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. No new scalability targets: single owner, single monolith deployable, single PGlite/Postgres handle, no new persistent data; reuse existing DB handle and job runner; no scaling strategy change. (2026-12-18T14:50:00Z)

## Q4. [Architect] What reliability requirements apply to the skeleton unit?

- A. Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore, fail-closed cap/pause, no new availability target beyond existing repo posture.
- B. Define new SLOs/availability targets for U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing reliability posture: append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore, fail-closed cap/pause, no new availability target beyond existing. (2026-12-18T14:50:00Z)

## Q5. [Architect] What observability requirements apply to the skeleton unit?

- A. Reuse existing observability: redacting structured logger, append-only audit entries, `/api/health` and `/api/ready` checks, CI console timing/budget; no new metrics or dashboards for the skeleton.
- B. Add new metrics/alerts/traces for U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing observability: redacting structured logger, append-only audit entries, /api/health and /api/ready checks, CI console timing/budget; no new metrics or dashboards for the skeleton. (2026-12-18T14:50:00Z)

## Q6. [Architect] What tech stack decisions apply to the skeleton unit?

- A. Reuse the existing approved tech stack (Next.js 15 App Router, TypeScript strict, Drizzle/Postgres or PGlite, Vitest/Playwright/axe, existing console/ui tokens, existing u1–u9 modules); no new dependencies, frameworks, databases or infrastructure tools.
- B. Introduce new dependencies/frameworks for U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse the existing approved tech stack (Next.js 15 App Router, TypeScript strict, Drizzle/Postgres or PGlite, Vitest/Playwright/axe, existing console/ui tokens, existing u1–u9 modules); no new dependencies, frameworks, databases or infrastructure tools. (2026-12-18T14:50:00Z)

## Consolidated Summary Confirmation

- Q1 A — No new performance targets; reuse existing repo budgets and CI performance checks; no added runtime path or live provider calls.
- Q2 A — Reuse existing security boundaries (owner session, same-origin, provider signature, scheduler credential, secret redaction, fail-closed cap/pause); no new security surface in U1.
- Q3 A — No new scalability targets; single owner/monolith/single DB handle; reuse existing DB handle and job runner.
- Q4 A — Reuse existing reliability posture (append-only audit, transactional boundaries, PGlite/Postgres, free-tier backup/restore, fail-closed cap/pause); no new SLO/availability target.
- Q5 A — Reuse existing observability (redacting logger, audit entries, /api/health and /api/ready, CI console timing/budget); no new metrics/dashboards for skeleton.
- Q6 A — Reuse existing approved tech stack (Next.js 15 App Router, TypeScript strict, Drizzle/Postgres or PGlite, Vitest/Playwright/axe, existing console/ui tokens, existing u1–u9 modules); no new dependencies/frameworks/databases/infrastructure tools.

- Looks correct
- Request changes

[Answer]: Looks correct
