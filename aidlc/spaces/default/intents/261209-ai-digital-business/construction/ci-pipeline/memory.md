<!-- INVARIANT: examples are single-line HTML comments so a fresh template parses to total=0 (MEMORY_EMPTY). Do NOT un-comment or split across lines. t100 guards this. -->
> This file is kept up to date automatically while the stage runs.

## Interpretations
<!-- example: 2026-05-29T10:14:32Z — chose REST over GraphQL; the consuming team only needs CRUD, revisit if subscriptions land -->
- 2026-12-16T22:35:22Z — treated the existing `ci-pipeline` markdown files from the earlier U1–U5 run as stale and rewrote them for the assembled U1–U9 project and the approved Build and Test evidence; prior answers Q1–Q3 were preserved verbatim and new stage requirements came from the approved Build and Test / mentor review, not invented interview answers.

## Deviations
<!-- example: 2026-05-29T10:14:32Z — skipped the optional caching layer the stage prose suggested; the dataset is small enough that it adds risk -->
- 2026-12-16T22:35:22Z — updated `.github/workflows/ci.yml` within CI Pipeline ownership: kept the single `run: npm run ci` command and 30-minute timeout, added `workflow_dispatch`, live-provider flag/credential refusal, least-privilege `contents: read`, and `actions/upload-artifact@v4` evidence upload.

## Tradeoffs
<!-- example: 2026-05-29T10:14:32Z — picked TDD over BDD this run; the team is unit-first and the domain is well-understood -->
- 2026-12-16T22:35:22Z — upload only `coverage/coverage-summary.json` and `test-results/` instead of all of `coverage/` so the artifact does not include the large generated `coverage/.next-e2e*` build directories; full workflow logs remain in GitHub Actions.
- 2026-12-16T22:35:22Z — kept trigger scope to pull requests, push to `main` and manual `workflow_dispatch` per release guidance; did not add CI to every feature-branch push, and did not merge or open a PR from this stage.

## Open questions
<!-- example: 2026-05-29T10:14:32Z — confirm the retention window with compliance before the next stage hardens the schema -->
- 2026-12-16T22:35:22Z — a clean GitHub-hosted run on the release-candidate commit has not yet been observed in this local session; the workflow and evidence upload are ready and must pass on the release-candidate PR before promotion.
- 2026-12-16T22:35:22Z — final release remains conditional Go until owner live qualification (Meta/Instagram, Razorpay test mode, model provider, production Postgres/Render cold start, encrypted backup/restore drill, external free monitor).
- 2026-12-16T23:05:00Z — hosted GitHub Actions run 49924694901 passed in 12m 2s on PR #1 head 591bdf8/feature tree ce7e89b; artifact ci-evidence-e48030eb84009def561779f60cc00116e6609b98 downloaded and inspected (coverage 85.16% lines/statements, 75.91% branches, 88.43% functions, 1,882 tests, 77 Playwright tests, timing p95 83-132ms). PR remains open/unmerged pending human owner approval; docs-only commit after this run does not change code/tests/workflow.
