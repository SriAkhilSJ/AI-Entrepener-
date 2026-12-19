# Evidence

## Participants

- Lead: `aidlc-pipeline-deploy-agent` (worked alone; the collaborators switch is off for this scope, so no support contributions were produced).

## Sources inspected

- Reverse-engineering knowledge base at commit `6d8fcd34812738db8c583d1013a25d07ca41b70f`: `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/` (`business-overview.md`, `architecture.md`, `code-structure.md`, `technology-stack.md`, `dependencies.md`, `code-quality-assessment.md`) and the reverse-engineering `developer-scan.md`.
- Workspace configuration read from disk: `package.json`, `.github/workflows/ci.yml`, `.github/workflows/ops-backup.yml`, `.github/workflows/ops-drill.yml`, `docs/ops-runbook.md` (deployment/smoke/rollback section), `README.md`.
- Git history: `git log --graph --oneline --all --decorate`, branches, tags, HEAD (`6d8fcd34812738db8c583d1013a25d07ca41b70f`, currently checked out on `design/founder-intelligence-content-quality`, level with `main` and `origin/main`).
- Existing memory baseline: `aidlc/spaces/default/memory/team.md`, `project.md`, `org.md`; prior intent's practices-discovery artifacts under `aidlc/spaces/default/intents/261209-ai-digital-business/inception/practices-discovery/`.
- Intent context: `aidlc/spaces/default/intents/261217-first-rupee/aidlc-state.md`, `ideation/scope-definition/scope-document.md`, `ideation/intent-capture/intent-statement.md`, `ideation/feasibility/constraint-register.md`.
- Scan-only: no tests, builds, or programs were run.

## What the evidence showed

- **Way of working:** `main` is the default and integration branch; history contains merge commits from pull requests (#1 `u9-operations`, #2 `fix/live-signin-redirect`, #3 `feat/supabase-storage`, #4 `fix/supabase-media-readiness`) plus unmerged feature branches (`design/founder-intelligence-content-quality`, `feat/agent-generated-reels`, `business/agent-cycle-1`) and merged unit branches (`u1-foundation` through `u9-operations`). No tags exist. Commit messages follow a unit/stage prefix style. Branch protection and PR review settings are not visible from repo files.
- **Walking skeleton:** the existing baseline (thin end-to-end slice first) matches the intent's scope document, which sequences the smallest live slice — connect → draft → approve → publish one post → record — before the rest.
- **Testing posture:** Vitest (224 test/spec files, PGlite fixture harness, coverage thresholds lines 80 / statements 80 / functions 80 / branches 75), Playwright (15 specs, three projects/servers, axe accessibility scans), `npm run ci` chain (typecheck → lint → no-live guard → coverage → build → console budget → e2e → console timing), and a CI workflow that refuses live provider flags/credentials. This supports the affirmed test-after posture for the important paths. `Test Strategy` is Standard and scope `feature` adds an 80% line-coverage floor.
- **Deployment and environment topology:** one production environment, no staging. `.github/workflows/ci.yml` runs on push `main`, PRs and manual dispatch, holds no secrets and never deploys; its comment and `docs/ops-runbook.md` say Render deploys `main` via dashboard config only after required checks pass. Render free web service with an external free keep-alive ping to `/api/health` every 10 minutes; Vercel Hobby previews only per U6 docs. Rollback is a Render dashboard redeploy of the previous successful build. Smoke checks: `/api/health` 200, `/api/ready`, `/console` redirect to `/signin`, unauthenticated `/api/console/*` 401, `/queue` reachable. Scheduled workflows cover daily encrypted backup, missed-backup watch and weekly restore drill. No deployment workflow file exists; no `npm audit`/SAST/CodeQL step is configured.
- **Code style:** ESLint 9 flat config with `next/core-web-vitals` and `next/typescript`, `no-console` (shared logger only) and `react/no-danger` bans; TypeScript strict plus `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`; no Prettier/Biome formatter configured; deterministic, plain naming and "why" headers are the visible conventions.
- **Hard constraints:** `project.md` already carries four stamped `ALWAYS` rules and three stamped `NEVER` rules. This intent's `intent-statement.md` repeats those existing fences and also states three owner constraints not yet in `project.md`: ₹10/day and ₹500 lifetime model caps, no paid ads, and no fabricated numbers or revenue. Those are the only new human-stated hard constraints drafted in `discovered-rules.md`.

## Interview decisions (confirmed)

1. **Q1 — Way of working (A):** branch per change with pull-request review, then merge into `main` (squash or regular merge as the PR allows).
2. **Q2 — Walking skeleton (A):** build the thin end-to-end slice first — connect → draft → approve → publish one post → record — then add features.
3. **Q3 — Testing posture (A):** test-after for the important paths (approval boundary, publish step, money path); keep the 80% coverage floor, no live external calls in tests, existing tests stay green.
4. **Q4 — Deployment (A):** Render free web service as production (current code/docs), Vercel Hobby only for previews; deploy on merge to `main`; no staging; dashboard redeploy rollback; smoke checks and keep-alive ping.
5. **Q5 — Code style (A):** repo tool defaults — ESLint config (including `no-console` and `react/no-danger`), strict TypeScript flags, no custom formatter; readability for a non-technical owner matters more than idiom.
6. **Q6 — Discovered rules (A, B, C):** promote the three new hard constraints — ALWAYS keep model spend within the ₹10/day and ₹500 lifetime caps; NEVER run paid ads; NEVER fabricate numbers or revenue. Existing `project.md` rules remain unchanged and are not restated.

## Unresolved uncertainty

None. All gaps the evidence could not settle were confirmed in the interview; the remaining repo observations (no tags/release workflow, no branch-protection file visible, no SAST/`npm audit` step) are consistent with the affirmed deploy-on-merge practice and do not block the practices record.
