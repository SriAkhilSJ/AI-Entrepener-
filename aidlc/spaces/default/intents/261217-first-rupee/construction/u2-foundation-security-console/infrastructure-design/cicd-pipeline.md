# Infrastructure Design — CI/CD Pipeline (u2-foundation-security-console)

## Sources

- [nfr-design] `construction/u2-foundation-security-console/nfr-design/observability-requirements.md`
- [practices] `inception/practices-discovery/team-practices.md` (CI gate)
- [requirements] `inception/requirements-analysis/requirements.md`

## CI/CD pipeline

U2 adds **no new pipeline stage**. It reuses the existing CI gate and deployment posture.

| Stage | Gate | Owner |
|---|---|---|
| Typecheck | `tsc --noEmit` | CI |
| Lint | ESLint 9 flat config (Next core-web-vitals + TypeScript) | CI |
| No-live guard | Refuse live flags/secrets in tests | CI |
| Coverage | Vitest thresholds (lines/statements/functions 80, branches 75) | CI |
| Build | Next.js production build | CI |
| Console budget | gzipped First Load JS ≤ 180 KB | CI |
| E2E | Playwright browser specs with axe scans against PGlite fixtures | CI |
| Console timing | p95 navigation timing (20 samples after warm-up) | CI |
| Deploy | Render free web service deploys `main` after required checks pass via dashboard config; Vercel Hobby previews on PR | Owner/Render/Vercel |

## Secrets management

- Secrets remain in environment variables / existing secret store; no new secrets introduced by U2.
- CI refuses live flags/secrets in tests; no new secret rotation policy.

## Rollback

- Redeploy the previous successful Render build from the dashboard. No new rollback procedure.

## Summary

No new build stages, test stages, deployment stages, environment promotion, rollback procedures, feature flags or artifact management changes for U2. CI/CD posture inherited unchanged. Permission-mode and cap/pause tables added via Drizzle migrations (code, not infra).