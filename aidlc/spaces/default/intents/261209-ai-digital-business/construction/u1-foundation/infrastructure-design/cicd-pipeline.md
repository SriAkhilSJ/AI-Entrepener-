# CI/CD Pipeline — U1 Foundation

## Pipeline

One GitHub Actions workflow, `.github/workflows/ci.yml`, triggered on pull request and on push to `main`. It has **one verification step**: it sets up Node 20 with npm cache, runs `npm ci`, then runs **`npm run ci`** — nothing else.

`npm run ci` chains, in this order:

1. `npm run typecheck`
2. `npm run lint`
3. `npm run test:coverage` (the 80% line floor)
4. `npm run build`
5. `npm run test:e2e` against the built app with the stub seams (`MODEL_LIVE=0`, `INSTAGRAM_LIVE=0`)

A developer runs the same single line locally. CI never re-lists the steps, so the command and the workflow cannot drift.

## Branch and merge

- `main` is protected. A change lands through a pull request with at least one review from the second builder (team practice).
- No direct pushes; no long-lived branches; squash-merge to keep a linear history.
- A red check blocks the merge. A failing migration blocks the deploy, not just the merge.

## Deploy

- Merge to `main` triggers the host's build (Vercel/Render) from the same commit that passed CI.
- Migrations run as an explicit pre-deploy step against the direct connection; a failure aborts the deploy and leaves the previous version serving.
- **Rollback:** redeploy the previous successful deployment from the host dashboard. Migrations are additive in version one, so a rollback needs no down-migration.
- Preview deployments per pull request use a separate database or schema; they never touch production rows.

## Secrets

- CI holds no production secret. Tests use fixtures and the stub seam.
- The host holds `DATABASE_URL`, `DIRECT_DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY_V1`, `SUPABASE_*` and `APP_ORIGIN`.
- A secret pasted in a chat or committed is a launch blocker: rotate first, then deploy.

## What this unit adds

U9 owns the full pipeline (C15, health, deploy). This file fixes the pipeline U1 must pass to be considered built: typecheck, lint, coverage, build, e2e — and the rule that main is the only deploy branch.

## Free-tier reality

GitHub Actions minutes on a public repository are free; a private repository has a monthly quota. The workflow is kept under 10 minutes by caching npm and running e2e against the production build once, not per test file.
