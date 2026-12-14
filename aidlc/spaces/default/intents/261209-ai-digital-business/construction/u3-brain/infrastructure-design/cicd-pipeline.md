# CI/CD Pipeline — U3 Brain

The project's single workflow and one command, unchanged: `npm run ci`.

What U3 contributes:

1. `drizzle/0008_u3_brain.sql` — additive; a failed migration blocks deploy.
2. Unit and integration tests under `tests/brain/` run by `npm run test:coverage`, under the same 80% floor.
3. No live search or model call in any test: `MODEL_LIVE=0`; the hub is stubbed.
4. The unit checkpoint (`typecheck && lint && test:coverage && build`) is the gate for Bolt 3.

Rollback: additive migration, redeploy the previous build.
