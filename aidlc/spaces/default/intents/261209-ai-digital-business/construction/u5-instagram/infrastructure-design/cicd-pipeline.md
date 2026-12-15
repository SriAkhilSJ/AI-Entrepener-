# CI/CD Pipeline — U5 Instagram

The project's single workflow and one command stay unchanged: `npm run ci`.

What U5 contributes:
1. `drizzle/0010_u5_instagram.sql` — additive U5 migration (six tables + indexes); a failed migration blocks deploy. Rollback is previous build redeploy; no destructive step.
2. Unit/integration tests under `tests/instagram/` and route/webhook tests under `tests/api/u5-*.test.ts`, run by `npm run test:coverage` under the same 80% threshold; tests never call live Instagram/Meta or paid services (`InstagramClient` stub seam; webhook HMAC computed with test app secret).
3. Webhook route `/api/webhooks/instagram` is covered by signature 401/404-audit/replay/concurrent-duplicate tests with no live calls; owner routes require session + CSRF.
4. No new paid dependency or secret required for CI: Meta app secret/Instagram tokens are not needed in CI (stubbed); production needs rotated Meta app secret and Instagram tokens configured in server env/U1 secret store before live U5 connectivity.
5. The unit checkpoint (`npm run typecheck && npm run lint && npm run test:coverage && npm run build`) is the gate for Bolt 5.
6. Deploy from `main` on merge per team practice; `/api/webhooks/instagram` must be publicly reachable over HTTPS in production; no paid hosting. Vercel Hobby non-commercial consideration remains flagged for v1 before first paid sale.

Pipeline stages (unchanged): install -> typecheck -> lint -> test:coverage (with U5 tests and stubs) -> build -> e2e (existing, including U5 console states when U8 lands) -> deploy from `main`.
