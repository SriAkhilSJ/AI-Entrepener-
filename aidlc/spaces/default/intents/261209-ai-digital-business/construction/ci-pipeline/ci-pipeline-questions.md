# CI Pipeline — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Approved `mvp` scope; free hosting only; one owner account; branch + PR review before `main`.
- [memory:M1] ALWAYS keep `main` as the branch work merges into.
- [memory:M2] ALWAYS run on free hosting in version one; no paid hosting, no app-store build.
- [build-and-test] `construction/build-and-test/test-results.md`, `build-and-test-summary.md`, `cross-unit-traceability.md` (approved with AC5.1.4 recorded as Deferred / Not Met).

## Q1. [Gate] What must pass before anything reaches `main`?

- A. The whole chain: type check, lint, live-provider guard, all tests with the coverage floor, production build, console bundle budget, browser suite and production console timing gate — and no bypass
- B. Type check and tests only; the rest on a nightly run
- C. Nothing automatic; the owner runs it when they remember
- X. Other (please specify)

[Answer]: A. The whole chain, no bypass. There is one person and one branch: a gate that can be skipped is a gate that will be skipped at 11pm.

## Q2. [Deploy] What happens when `main` moves?

- A. Render redeploys, the migration runs first, then a health check; a failure keeps the previous instance alive
- B. Deploy on a tag, by hand
- C. Deploy on a schedule
- X. Other (please specify)

[Answer]: A. On merge, with the health check as the proof, and the previous instance kept alive on failure.

## Q3. [Secrets] What if a live key is present in CI?

- A. The workflow refuses to run at all
- B. It runs and warns
- C. It runs normally
- X. Other (please specify)

[Answer]: A. It refuses. A CI run that can post to Instagram or take a payment is an incident waiting for a typo.

## Pipeline requirements carried from approved Build and Test and release guidance

These are requirements, not new interview questions:

- Run the full `npm run ci` gate in GitHub Actions on every pull request and every push to the release branch `main`; also allow manual `workflow_dispatch` on the selected branch/commit. Do not describe the local Windows evidence log as a GitHub-hosted run.
- Pin Node (`22`), npm lockfile (`npm ci`), and action versions (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`).
- Preserve all thresholds: compile/type check clean; 0 lint errors; live-provider guard; 80% lines/statements/functions and 75% branches coverage floors; production build; 180 KB console bundle budget; Playwright real-Chromium suite; 2 s console p95 timing gate. Never silently skip browser, security or timing checks.
- Upload CI evidence with `if: always()` (`coverage/coverage-summary.json`, `test-results/` including Playwright failure traces/screenshots) and make workflow logs available.
- Refuse live provider flags (`RAZORPAY_LIVE`, `INSTAGRAM_LIVE`, `MODEL_LIVE`) and provider credentials in CI; never expose production secrets to the workflow; no deploy step from CI.
- Deployment is conditional on required CI checks passing on the exact release-candidate commit; after CI Pipeline, owner-live qualification (Meta, Razorpay test mode, model, Postgres/Render cold start, backup/restore, external monitor) remains required before Go. AC5.1.4 stays a documented Deferred / Not Met v1 limitation.
