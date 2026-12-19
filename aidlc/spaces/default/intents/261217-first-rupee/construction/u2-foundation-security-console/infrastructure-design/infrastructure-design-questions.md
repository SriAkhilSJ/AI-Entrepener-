# Infrastructure Design — Questions (u2-foundation-security-console)

## Sources

- [nfr-design] `construction/u2-foundation-security-console/nfr-design/` (all six artifacts)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md`
- [practices] `inception/practices-discovery/team-practices.md` (Deployment)

## Q1. [AWS Platform] What deployment strategy should U2 use?

- A. Reuse the existing deployment: Render free web service is production; Vercel Hobby for previews only; no new services, containers, serverless functions, queues, caches, VPCs or paid infrastructure; all U2 work ships in the existing Next.js 15 monolith
- B. Add new cloud resources for U2
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse the existing deployment: Render free web service is production; Vercel Hobby for previews only; no new services, containers, serverless functions, queues, caches, VPCs or paid infrastructure; all U2 work ships in the existing Next.js 15 monolith. (2026-12-18)

## Q2. [AWS Platform] What monitoring and CI/CD approach should U2 use?

- A. Reuse existing observability and CI: redacting logger, append-only audit, /api/health and /api/ready checks, GitHub Actions encrypted backups/restore drills, and npm run ci (typecheck, lint, no-live guard, coverage, build, console budget, e2e, console timing); no new dashboards, alerts, traces or pipeline stages for U2
- B. Add new monitoring/alerting or CI stages for U2
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing observability and CI: redacting logger, append-only audit, /api/health and /api/ready checks, GitHub Actions encrypted backups/restore drills, and npm run ci (typecheck, lint, no-live guard, coverage, build, console budget, e2e, console timing); no new dashboards, alerts, traces or pipeline stages for U2. (2026-12-18)

## Consolidated Summary Confirmation

- Q1 A — Reuse existing deployment; no new infrastructure.
- Q2 A — Reuse existing observability and CI; no new monitoring or pipeline stages.

- Looks correct
- Request changes

[Answer]: Looks correct