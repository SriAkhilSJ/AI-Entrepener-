# Team Practices

## Way of Working

- **Integration branch**: main
- A branch per change, with a pull-request review before merging into `main` when it works (squash or regular merge as the PR allows). No long-lived branches, no `develop`.
- Two people build this project; the product keeps **one owner account**. Every product decision and approval is the owner's.
- The owner is the only approver of anything public; the agent prepares and the owner decides.
- The first build is a thin end-to-end slice, then features are added on top.

## Walking Skeleton

We build a thin end-to-end slice first: a minimal version that runs the whole way through — connect, draft, approve, publish one post, record — before any feature is built out. The slice proves the pieces connect.

## Testing Posture

- **Methodology**: test-after
- **Methodology evidence**: the existing suite and CI gates were built alongside features; the owner affirmed test-after for the important paths, keeping the 80% coverage floor, no live external calls in tests, and existing tests green.
- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.
- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.
- Existing tests must stay green when a change lands.
- Keep the 80% coverage floor (Vitest thresholds: lines/statements/functions 80, branches 75).
- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam.
- The repo runs Playwright browser specs with axe accessibility scans against PGlite fixtures and runs the whole gate in CI (`npm run ci`: typecheck → lint → no-live guard → coverage → build → console budget → e2e → console timing).

## Deployment

- Render free web service is production (current code/docs); Vercel Hobby is only for previews. No paid hosting in version one.
- Rationale: the budget is ₹100–500 one-time; a monthly host bill would break it, and Render's free tier sleeps when idle.
- No app-store build in version one: store fees and review time are both real costs.
- Deploy from `main` on merge; there is no staging environment at this scale. CI runs on push to `main` and pull requests with no deploy job; Render deploys `main` after required checks pass via the dashboard config.
- Rollback: redeploy the previous successful Render build from the dashboard.
- Post-deploy smoke checks cover `/api/health`, `/api/ready`, `/console` redirecting to `/signin`, unauthenticated `/api/console/*` returning 401, and `/queue` remaining reachable; an external free keep-alive ping hits `/api/health` every 10 minutes.
- Scheduled GitHub workflows run daily encrypted backups, a missed-backup watch and a weekly restore drill.

## Code Style

- Repo tool defaults: ESLint 9 flat config extends Next's `next/core-web-vitals` and `next/typescript` with `no-console` (shared logger only) and `react/no-danger` bans; TypeScript is strict with `noUncheckedIndexedAccess`, `noImplicitOverride` and `noFallthroughCasesInSwitch`; no custom formatter (Prettier/Biome) is configured.
- Readability for a non-technical owner matters more than idiom: clear file names and short functions beat clever abstractions; names use literal domain terms.
