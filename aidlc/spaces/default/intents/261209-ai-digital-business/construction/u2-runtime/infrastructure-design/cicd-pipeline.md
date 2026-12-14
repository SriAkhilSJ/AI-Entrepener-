# CI/CD Pipeline — U2 Runtime

The pipeline is the project's one workflow, `.github/workflows/ci.yml`, and the one command `npm run ci`. U2 adds **no new pipeline stage**; it adds tests and one migration.

## What U2 must contribute to the pipeline

1. `drizzle/0002_u2_runtime.sql` — additive tables for jobs, provider config, quality evaluations, cap state, reservations, operations, money exceptions, media and delivery grants. A migration failure blocks the deploy.
2. Tests run by `npm run test:coverage`, so they are part of the same 80% floor.
3. No live provider call in any test: `MODEL_LIVE=0` in CI; a test that needs a provider uses the stub.

## Gates

| Gate | What runs |
|---|---|
| Pull request | `npm run ci` (typecheck, lint, unit+integration, build) |
| Unit checkpoint (Bolts 1–7) | `npm run typecheck && npm run lint && npm run test:coverage && npm run build` |
| Merge to `main` | the same command, plus the host deploy |
| Release (after Bolt 9) | the full CI including E2E and the operational checks |

## Rollback

Migrations are additive; a rollback redeploys the previous build. A money migration is never destructive in the same release that introduces it.
