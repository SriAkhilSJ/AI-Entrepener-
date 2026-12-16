# CI Configuration

One repository, one integration branch (`main`), one deployable, one workflow: `.github/workflows/ci.yml` runs the same single command the developer runs locally, `npm run ci`.

## 1. Triggers and branch strategy

| Trigger | What runs |
|---|---|
| Pull request to any branch (required before merge) | full `npm run ci` gate + evidence upload |
| Push to `main` (release branch) | full `npm run ci` gate + evidence upload |
| Manual `workflow_dispatch` | full `npm run ci` gate on the chosen ref/commit + evidence upload |

Branch strategy: short-lived branch per change; pull request review before merge; squash-merge into `main`; no direct pushes to `main`; `main` is the only deploy branch. The workflow does not deploy; Render deploys `main` only after required checks pass on that commit. `concurrency: group: ci-${{ github.ref }}` with `cancel-in-progress: true` avoids duplicate runs for a superseded branch head.

## 2. Workflow steps (`.github/workflows/ci.yml`)

| Step | Command / action | Purpose |
|---|---|---|
| 1 | `actions/checkout@v4` | checkout exact commit under test |
| 2 | `actions/setup-node@v4` with Node `'22'`, `cache: npm` | pinned runtime and lockfile cache |
| 3 | `npm ci` | reproducible install from lockfile |
| 4 | `npx playwright install --with-deps chromium` | real browser engine for e2e/accessibility/timing |
| 5 | live-provider refusal shell guard | refuse `RAZORPAY_LIVE`, `INSTAGRAM_LIVE`, `MODEL_LIVE` when set to `1`; refuse `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `INSTAGRAM_ACCESS_TOKEN`, `META_ACCESS_TOKEN`, `MODEL_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` if present; exits non-zero before build/tests |
| 6 | `npm run test:shop:no-live` | the shop's own no-live refusal suite, named separately (21 tests) |
| 7 | `npm run ci` | the single full chain (below) |
| 8 | `actions/upload-artifact@v4`, `if: always()`, name `ci-evidence-${{ github.sha }}`, paths `coverage/coverage-summary.json` and `test-results/`, retention 7 days, `if-no-files-found: ignore` | evidence upload on pass or failure |

Workflow permissions: `contents: read` only. `timeout-minutes: 30`. No production/live secret is supplied; no deployment step exists.

### The full chain inside `npm run ci`

| Order | Command | Gate it enforces |
|---|---|---|
| 1 | `npm run typecheck` | `tsc --noEmit` clean |
| 2 | `npm run lint` | eslint 0 errors |
| 3 | `npm run test:shop:no-live` | 21 live-provider refusal tests pass |
| 4 | `npm run test:coverage` | full Vitest/PGlite suite + global coverage floors: lines/statements/functions >= 80%, branches >= 75% |
| 5 | `npm run build` | production Next.js build succeeds with all routes |
| 6 | `node scripts/console-budget.mjs` | Console First Load JS <= 180 KB gzip |
| 7 | `npm run test:e2e` | Playwright real Chromium suite (seeded 3100, empty-install 3101, console 3102), 77 tests at Build and Test approval, including axe accessibility |
| 8 | `npm run test:perf:console` | production-build console timing gate on port 3200: 6 routes, 3 warm-ups + 20 samples, p95 <= 2000 ms, portfolio strict `< 2000 ms`, cold start reported separately |

`npm run ci` is unchanged from Build and Test (`typecheck && lint && test:shop:no-live && test:coverage && build && console-budget && test:e2e && test:perf:console`). CI never re-lists those individual steps; the workflow calls `npm run ci` once, so local and hosted gates cannot drift.

## 3. Evidence and report location

- On every run, `test-results/` may hold Playwright failure traces/screenshots; `coverage/coverage-summary.json` holds the coverage summary; the workflow's stdout/stderr is retained in GitHub Actions logs. On failure, the uploaded artifact `ci-evidence-<full-sha>` is retained for 7 days.
- **Hosted GitHub Actions verification: PASS.** Pull request #1 (`https://github.com/SriAkhilSJ/AI-Entrepener-/pull/1`) triggered workflow run `49924694901` (`https://github.com/SriAkhilSJ/AI-Entrepener-/actions/runs/49924694901`) on branch head `591bdf8` (feature tree `ce7e89b`, the exact CI Pipeline code/config tree; the branch merge commit adds only `origin/main` ancestry with no file changes). The run concluded **success** in **12m 2s** (within the 30-minute timeout): 209 Vitest files / 1,882 tests passed; hosted coverage 85.16% lines/statements (47522/55803), 88.43% functions (1989/2249), 75.91% branches (9518/12537); console budget 132.3 KB gzip; 77 Playwright real-Chromium tests passed (3.3m); console timing p95 83–132 ms with cold start 168 ms; live-provider refusal guard passed.
- The uploaded artifact `ci-evidence-e48030eb84009def561779f60cc00116e6609b98` (4,455,516 bytes; named for the GitHub pull_request merge ref SHA `e48030eb84009def561779f60cc00116e6609b98`, tree identical to the PR head/feature tree) was downloaded and inspected: it contains `coverage/coverage-summary.json` and `test-results/`. The PR remains open and unmerged pending human owner approval. The verified feature tree is `ce7e89b` / PR head `591bdf8`; later docs-only commits (e.g. `b44df77` and the closeout note) do not change source/tests/workflow and trigger fresh automatic PR runs, which are not claimed as independently verified here.
- Stage 20 local verification after the workflow update: `npm run typecheck` exit 0, `npm run lint` exit 0 (0 errors, 46 existing warnings), and `npx vitest run tests/ops/ci-contract.test.ts` 7 tests passed. Build and Test local evidence from the pre-hosted run remains recorded in `construction/build-and-test/test-results.md` and `build-and-test-summary.md` with the exact tested source tree (`c12d6cb`, approved with exception `8d0299e`); do not confuse that local Windows log with this hosted run.

## 4. What CI must never do

| Never | Why |
|---|---|
| call Instagram/Meta, Razorpay or the model/search provider | it would post publicly or spend the owner's money on every push |
| hold a live provider credential or production secret | the guard above refuses flags/keys; tests use fixtures and stub seams; restore owner token is never in workflows |
| deploy from a branch or bypass a failed check | `main` + protected branch/PR checks are the only release path; Render deployment is conditional on checks passing |
| lower coverage/timing/bundle thresholds, skip Chromium/tests, or hide a failed step | a green check must mean the same gate passed; do not weaken targets to make a build pass |
| describe a local log as hosted CI evidence | separate local Build and Test evidence from GitHub Actions runs |

## 5. Caching, cost and quotas

- npm download cache: built-in `actions/setup-node` cache keyed by `package-lock.json`.
- Playwright Chromium installed per run; no paid service, no paid runner, no Docker, no new npm dependency.
- The hosted Ubuntu run completed in **12m 2s**, well within the 30-minute timeout (local Windows final gate took ~25-30 minutes). If a future hosted run exceeds 30 minutes, inspect `test:coverage`/e2e timings and optimize test execution (parallelism where safe) rather than weakening checks; keep the timeout explicit and make any change through review.
- GitHub Free private-repo allowance is 2,000 Linux minutes/month; scheduled ops workflows (backup/watch/drill) are designed for <=~100 minutes/month (see `docs/ops-runbook.md` and `tests/ops/ci-contract.test.ts`); this CI workflow runs on PR/push/manual and adds no monitor schedule.
- No paid hosting, app-store build, paid database, backup SaaS or paid monitoring is introduced.

## 6. Guards that make the pipeline safe

A build without `RAZORPAY_LIVE=1` refuses to construct a live Razorpay client (`tests/shop/provider.test.ts`); without `INSTAGRAM_LIVE=1` refuses a live Instagram client (`tests/voice/platform/live-guard.test.ts`); without `MODEL_LIVE=1` refuses a live model endpoint (`tests/mind/model.test.ts`). CI runs with no live flags/credentials, so a compromised runner still cannot post or charge. U9 owner-only restore is local CLI only and never a workflow or route.
