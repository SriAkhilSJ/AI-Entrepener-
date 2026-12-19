# Infrastructure Design — Questions (u1-loop-skeleton)

## Sources

- [nfr-design] `construction/u1-loop-skeleton/nfr-design/` (all six artifacts)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md`
- [practices] `inception/practices-discovery/team-practices.md` (Deployment)
- [requirements] `inception/requirements-analysis/requirements.md`

## Q1. [AWS Platform] What deployment strategy should U1 use?

- A. Reuse the existing deployment: Render free web service is production; Vercel Hobby for previews only; no new services, containers, serverless functions, queues, caches, VPCs or paid infrastructure; all U1 work ships in the existing Next.js 15 monolith
- B. Add new cloud resources for U1 (e.g., new service, queue, cache)
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse the existing deployment: Render free web service is production; Vercel Hobby for previews only; no new services, containers, serverless functions, queues, caches, VPCs or paid infrastructure; all U1 work ships in the existing Next.js 15 monolith. (2026-12-18T15:20:00Z)

## Q2. [AWS Platform] What monitoring and CI/CD approach should U1 use?

- A. Reuse existing observability and CI: redacting logger, append-only audit, `/api/health` and `/api/ready` checks, GitHub Actions encrypted backups/restore drills, and `npm run ci` (typecheck, lint, no-live guard, coverage, build, console budget, e2e, console timing); no new dashboards, alerts, traces or pipeline stages for U1
- B. Add new monitoring/alerting or CI stages for U1
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing observability and CI: redacting logger, append-only audit, /api/health and /api/ready checks, GitHub Actions encrypted backups/restore drills, and npm run ci (typecheck, lint, no-live guard, coverage, build, console budget, e2e, console timing); no new dashboards, alerts, traces or pipeline stages for U1. (2026-12-18T15:20:00Z)

## Consolidated Summary Confirmation

- Q1 A — Reuse existing deployment (Render free web service prod; Vercel Hobby previews only); no new services/containers/serverless/queues/caches/VPCs/paid infrastructure; all U1 work ships in existing Next.js 15 monolith.
- Q2 A — Reuse existing observability and CI (redacting logger, append-only audit, /api/health and /api/ready, GitHub Actions encrypted backups/restore drills, npm run ci); no new dashboards/alerts/traces/pipeline stages for U1.

- Looks correct
- Request changes

[Answer]: Looks correct
