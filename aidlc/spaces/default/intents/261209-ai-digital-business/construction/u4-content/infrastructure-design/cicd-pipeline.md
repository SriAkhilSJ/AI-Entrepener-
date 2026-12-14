# CI/CD Pipeline — U4 Content

The project's single workflow and one command stay unchanged: `npm run ci`.

What U4 contributes:
1. `drizzle/0009_u4_content.sql` — additive; a failed migration blocks deploy.
2. Unit/integration tests under `tests/content/` and route tests in `tests/api/u4-content.test.ts`, run by `npm run test:coverage` under the same 80% floor.
3. No live provider/Canva/render call in any test: `MODEL_LIVE=0`; ProviderHub and renderer seams stubbed; local renderer tests use real bytes.
4. The unit checkpoint (`typecheck && lint && test:coverage && build`) is the gate for Bolt 4.

Rollback: additive migration and previous build redeploy; no destructive step.
