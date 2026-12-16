# Quality Gates

Five gates stand between a commit and a real customer. Each has an owner, a trigger, and a failure that blocks promotion.

| # | Gate | Blocks | Passes when | Owner |
|---|---|---|---|---|
| G1 | **The full CI chain** | merging to `main` and therefore deployment | GitHub Actions `.github/workflows/ci.yml` runs on the pull request (and push to `main` / manual dispatch) and `npm run ci` exits 0 on the exact commit: typecheck, lint, no-live guard (21 tests), 209 Vitest files / 1,882 tests with coverage floors, production build, console budget 132.3 KB gzip <= 180 KB, 77 Playwright real-Chromium tests, console production timing p95 <= 2000 ms. **Hosted verification PASS:** PR #1 run `49924694901` succeeded in 12m 2s on feature tree `ce7e89b` (PR head `591bdf8`), artifact `ci-evidence-e48030eb84009def561779f60cc00116e6609b98` downloaded and inspected | CI + PR reviewer |
| G2 | **The live-provider guard** | the CI chain itself | no live provider flag (`RAZORPAY_LIVE`, `INSTAGRAM_LIVE`, `MODEL_LIVE`) is set to `1` and no provider credential (`RAZORPAY_*`, `INSTAGRAM_ACCESS_TOKEN`, `META_ACCESS_TOKEN`, `MODEL_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) is present; `npm run test:shop:no-live` passes; real live clients refuse construction without their flag. **Hosted verification PASS** in run `49924694901` (guard step and 21 no-live tests succeeded) | CI |
| G3 | **Release-candidate provenance and evidence** | release tagging/deployment | the release candidate is frozen at an exact full commit SHA; required checks passed on that same commit/PR; `ci-evidence-<sha>` artifact contains coverage summary and any Playwright traces/screenshots; no source/test/config change after the green run without a fresh check; branch protection requires the `ci` job. **Current state:** hosted CI success on PR #1 (head `591bdf8`, feature tree `ce7e89b`), artifact inspected; PR open/unmerged; branch protection/merge still requires owner action, so release provenance remains pending owner merge/freeze | CI + owner |
| G4 | **Deploy health, readiness and recovery** | production promotion | Render free web service deploys `main` only after G1/G2 pass on that commit; migration succeeds; smoke checks pass: `GET /api/health` 200 with exact `{app,db,lastTickAt,version}`, `GET /api/ready` 200 with C16 `{status:"ok",checks:{database,storage,queue}}` (cold start 503 reported separately), `/console` redirects to `/signin?next=%2Fconsole`, `/api/console/*` unauthenticated 401/foreign-origin write 403, legacy `/queue` reachable; encrypted backup and isolated restore drill have passed; rollback = redeploy previous successful Render build (no schema rollback in v1; U9 adds no migration) | Render + owner/U9 ops |
| G5 | **The owner's approval and live qualification** | publishing, replying, listing or selling to a real customer | owner explicitly approves that item in the review queue/session; live qualification checklist run once with real credentials: one controlled model operation, one Instagram connect/publish, one Razorpay test-mode payment/refund, production Postgres/Render behavior, backup/restore and external free monitor; Go/No-Go recorded with limitations | the owner |

## What each gate protects

- **G1** protects the product's promises: approval before any public action, one attempt/one post, paid-customer delivery, no unsourced claims, owner-only resume, capped spend, console accessibility and timing. Lowering a threshold, skipping Chromium/security/timing checks, or hiding a failed step is forbidden. The 80% lines/statements/functions and 75% branches floor in `vitest.config.ts` stays unchanged; actual Build and Test coverage was lines 84.46%, statements 84.46%, functions 89.73%, branches 75.68%. The 180 KB console budget and 2 s p95 timing limit stay unchanged.
- **G2** protects the owner's money and account: a CI run must never post publicly or charge a card. The guard is mechanical, checked in the workflow before build/tests and by tests that refuse live clients without the explicit flag. No production secrets are supplied to CI; `RESTORE_OWNER_TOKEN` stays owner-local and never appears in a workflow.
- **G3** protects provenance: the hosted workflow ran against the PR SHA, uploaded evidence on completion, and cancels only superseded runs of the same ref. Hosted run `49924694901` passed in 12m 2s on PR #1 feature tree `ce7e89b` (PR head `591bdf8`, PR merge-ref artifact `ci-evidence-e48030...`); the artifact was downloaded and inspected. Local Build and Test evidence (`ci-final5.log`/exit 0) remains separately tied to the source/config/test tree of commit `c12d6cb`; do not describe local logs as GitHub-hosted CI. The PR is open and unmerged pending human owner approval; merging and branch protection remain owner actions.
- **G4** protects the deploy and the owner's data: a deploy is not done until smoke checks and readiness pass in the target environment; migrations are additive; encrypted backups are private artifacts, the restore drill runs in an isolated ephemeral target and refuses production, and the owner-only restore CLI clears sessions and audits inside the transaction. Render free cold start is tolerated/reported, not treated as data failure.
- **G5** protects the business: nothing publishes, replies, lists or sells without the owner's explicit approval. That gate is not in CI because it is the product itself.

## Deferred / not-met exception visible to release

| Item | Status | Owner | Release rule |
|---|---|---|---|
| AC5.1.4 — resumed 12-stage workflow | **Deferred / Not Met** (accepted v1 limitation pending owner confirmation; not satisfied, not N/A) | U3 Brain (u2-runtime hand-off corrected) | Must appear in release notes/checklist; do not claim delivered; separate implementation/test follow-up. If owner requires whole-workflow resume for v1, loop back before release. |

Other known limitations that remain visible at release: live Meta/Instagram, Razorpay and model/search provider behavior is not exercised in CI; Render free-host cold start and production Postgres multi-session behavior are owner deployment checks; external monitor is owner-configured. Final release is **conditional Go**, not automatic Go, until those are evidenced and accepted.

## What would weaken a gate, and is therefore forbidden

| Weakening | Why refused |
|---|---|
| lowering coverage thresholds or console budget/timing limits | promises, not tuning knobs |
| skipping Chromium, security/no-live or timing steps in CI | a missing check is not a pass |
| `--no-verify`, force-push to `main`, bypassing required checks/branch protection | G1/G3 become decoration |
| setting a live key/flag in CI "just to test" | G2 exists for that exact typo |
| approving an item to "see if it works" in production | G5 is the owner's gate and the one that matters most |
| deploying a commit different from the one that passed CI | untraceable release; redeploy only the checked commit |

## Stage 20 closeout and owner handoff

| Item | Status |
|---|---|
| CI workflow implementation | **Complete** (`.github/workflows/ci.yml` at feature tree `ce7e89b`) |
| Local CI contract checks | **Passed** (typecheck, lint 0 errors, `tests/ops/ci-contract.test.ts` 7 tests) |
| GitHub-hosted full CI | **Passed** (run `49924694901`, 12m 2s, feature tree `ce7e89b` / PR head `591bdf8`) |
| Live-provider guard | **Passed** (hosted guard step and 21 no-live tests) |
| Evidence artifact | **Downloaded and inspected** (`ci-evidence-e48030eb84009def561779f60cc00116e6609b98`, coverage summary + test-results) |
| Construction boundary | **Pass with documented limitations** (`verification/phase-check-construction.md`) |
| Human PR approval and merge | **Pending** — PR #1 open, unmerged; no auto-merge |
| Production release | **Conditional Go** — not authorized by CI Pipeline alone |

**Evidence distinction:** the successful hosted run tested the PR feature tree at `ce7e89b` / PR head `591bdf8`. Later commits after that run (e.g., docs-only `b44df77` and this closeout note) change only documentation/audit artifacts and do not change application source, tests, package lockfile or workflow. They trigger fresh automatic PR CI runs; this record does not claim an independently observed green result for each later docs-only head. The verified CI implementation and feature tree remain `ce7e89b` / `591bdf8`.

**Owner handoff instructions:**

1. **PR approval:** human owner reviews and approves PR #1 (`https://github.com/SriAkhilSJ/AI-Entrepener-/pull/1`); no automatic merge.
2. **Merge and provenance:** after approval, merge to `main`, record the resulting full SHA, and verify the required `ci` check is green for that release-candidate commit; any subsequent source/test/workflow change requires a fresh green run.
3. **Branch protection:** confirm GitHub actually requires the `ci` check before merging and prevents bypasses/direct pushes.
4. **Deployment:** verify Render deployment and migrations, `/api/health` and `/api/ready`, console authentication/unauthorized API behavior, encrypted backup and isolated restore, and rollback to the previous successful Render build.
5. **Live qualification:** perform controlled owner-credential checks: one model-provider operation, one Instagram connect/publish, one Razorpay test-mode payment and refund, production Postgres/Render cold-start behavior, and external free-monitor verification. Keep public publishing/selling behind owner approval.
6. **Release decision:** record explicit Go/No-Go and owner acceptance/rejection of known v1 limitations. Keep **AC5.1.4 — resumed 12-stage workflow — Deferred / Not Met** visible in release notes; if the owner requires full workflow resume for v1, do not release until it is implemented and tested.

## Manual gate CI cannot replace

Before the first real post and first real rupee, run `construction/build-and-test/integration-test-instructions.md` §4 in order and `docs/ops-runbook.md` deployment/ops checks once with real owner credentials. This is the only way to prove the external services are wired, and it is why the app says "not connected" rather than pretending.
