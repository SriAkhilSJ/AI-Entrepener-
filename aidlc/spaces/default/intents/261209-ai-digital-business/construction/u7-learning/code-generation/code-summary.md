# Code Summary — u7-learning

## What was built

U7 Learning implements the full reviewed unit:

- C7 `MetricsPort` (`createMetricsVaultPort`) over idempotent project-scoped
  `learning_metric_fact` + derived `learning_metric_daily` rollup, exact
  `MetricsView` (honest `measured:false`, no reach field in daily rows, inclusive
  UTC dates, max `recordedAt` as `asOf`), bounded payload validation, safe
  integer bounds/overflow rollback, keyset rebuild <= 5,000 facts/batch, and
  additive default wiring in the U3/U5/U6 runtimes (injected stubs still win).
- Deterministic rolling-7-day weekly analysis (IST ISO week `weekKey`, one row per
  project/week, honest `NotEnoughData`, deterministic gate arithmetic and weakest
  gate tie order, pattern summary, weak-gate playbook evidence, due experiment
  evaluation, candidate DecisionRecord proposal, concurrent same-week safety).
- Append-only playbook entries (`learning_playbook_entry`) with immutable child
  evidence rows (`learning_playbook_evidence`, DB trigger refuses UPDATE/DELETE),
  deterministic S/N/net confidence, state-conditional retirement, evidence kept
  forever, no delete path.
- PlanChange proposal C13 through U3 `decisionStore` evidence validation (path a
  initial / path b failure pivot), atomic U4 `submitReviewItem` + PlanChange +
  audit transaction, exact approval binding via `getReviewItem` +
  `getApprovalForItem` + `getApproval`, Rejected terminal, non-niche
  Approved->Applied, niche applied only through additive U1
  `applyApprovedNicheChange`, one Experiment per plan started Running on Applied.
- Experiment lifecycle: Planned -> Running -> Succeeded/Failed/Inconclusive,
  due only at `now >= startedAt + 7d`, same gate value type for baseline/result,
  target formula, Inconclusive terminal on both Experiment and PlanChange with no
  failure/evidence/pivot, idempotent terminal states.
- Failure pivot: one next PlanChange per failure (`offer -> format -> angle ->
  offer`, `niche -> offer`, never auto-niche), deterministic proposal text naming
  next scope/gate/why, path (b) DecisionRecord reuse, audit reason
  `pivot_after_failure`; after three failures owner question set and no fourth
  plan/experiment; owner answer validation, audit/log without answer text, and
  streak reset for the next proposal.
- Owner routes `/api/learning/{metrics,playbook,playbook/[entryId]/retire,
  analyses,weekly/run,weekly/[analysisId]/answer,plan-changes,
  plan-changes/[planChangeId]/sync,experiments,ops}` with owner session + CSRF,
  strict Zod, project ownership, safe responses; dedicated
  `/api/learning/tick` with constant-time `X-Tick-Token`, portfolio audit on
  refusal, bounded <=20 projects / 45 s / 10 s per-project drain, failure
  isolation and idempotency. Existing `/api/tick` untouched.
- Additive U4 `reviewDesk.getApprovalForItem` and U1
  `applyApprovedNicheChange` plus the contract addendum recorded before
  application code.

Migration `drizzle/0012_u7_learning.sql` adds seven additive `learning_`-prefixed
tables; retired tables (`playbook_entry`, `weekly_analysis`, `plan_change`,
`stop_loss_state`) and retired modules are untouched.

## Files created/modified

| Area | Files |
|---|---|
| Contract addendum | `aidlc/spaces/default/intents/261209-ai-digital-business/inception/contract-design/contract-summary.md` (appended additive U4/U1 ports and C13 preview/hash binding; existing C9/C13 text unchanged) |
| Schema/migration/test setup | `drizzle/0012_u7_learning.sql`, `src/foundation/db/u7-schema.ts`, `src/foundation/db/schema.ts`, `src/db/schema.ts`, `tests/setup.ts` (`clearU7Tables`) |
| Additive cross-unit accessors | `src/foundation/content/reviewDesk.ts` (`getApprovalForItem`), `src/foundation/project/repo.ts` (`applyApprovedNicheChange`) |
| Additive C7 runtime wiring | `src/foundation/brain/runtime.ts`, `src/foundation/instagram/runtime.ts`, `src/foundation/commerce/runtime.ts` (default `createMetricsVaultPort`; stubs still win) |
| Logger compatibility fix | `src/shared/logger.ts` (`SECRET_KEY` still masks `key`/`api_key`/`apiKey`/`_key` but no longer masks safe closed event fields `weekKey`/`patternKey`) |
| Learning modules | `src/foundation/learning/{errors,runtime,repo,validation,metricsVault,domain,playbook,experiment,planChange,weeklyAnalysis,tick}.ts` |
| Owner/tick routes | `src/app/api/learning/shared.ts`, `src/app/api/learning/{metrics,playbook,analyses,plan-changes,experiments,ops,tick}/route.ts`, `src/app/api/learning/playbook/[entryId]/retire/route.ts`, `src/app/api/learning/weekly/run/route.ts`, `src/app/api/learning/weekly/[analysisId]/answer/route.ts`, `src/app/api/learning/plan-changes/[planChangeId]/sync/route.ts` |
| Tests | `tests/learning/{helpers,schema,accessors,repo,metricsVault,playbook,weeklyAnalysis,planChange,experiment,failurePivot,nfr-verification}.test.ts`, `tests/api/u7-learning.test.ts`, `tests/api/u7-tick.test.ts` |
| Documentation | this summary, `traceability.json`, `source-manifest.json`. README not changed per plan (no existing unit note requires a U7 section; notes kept here). |

## Plan assumptions recorded

- `learning_plan_change.decision_id` mirrors `evidence.decisionId` for the
  partial unique attempt-1 DecisionRecord guard and candidate query.
- `learning_playbook_evidence.outcome` is the closed nullable
  `improved|worse|neutral` enum behind the deterministic S/N/net confidence.

## Deviations / implementation notes

- **Direct proposal experiment provenance:** when an owner/Brain proposal is
  synced without a Ready weekly analysis containing `proposedPlanChangeId` (no
  Ready analysis, or only a `NotEnoughData` latest row), sync uses the latest
  Ready analysis or creates a deterministic Ready provenance analysis with a free
  past weekKey (`weakestGate: reach`, zero baseline) so
  `learning_experiment.analysis_id` is always a valid Ready FK and never attached
  to `NotEnoughData`.
- **Stored Approval invalidation:** when a PlanChange already carries an
  `approvalId`, sync re-verifies that Approval and returns `APPROVAL_STALE` if it
  became Invalidated; no Active Approval for an unapproved/unsynced item returns
  `APPROVAL_NOT_ACTIVE`.
- **C13 wrapper vs owner route:** `proposePlanChange` returns exactly
  `{ reviewItemId }`; `proposePlanChangeDetailed` and the owner POST route also
  expose `planChangeId`/the safe PlanChange.
- **Owner list responses:** `GET /api/learning/analyses` and answer responses
  omit `ownerAnswer` so free-text owner answers never leave the DB through list
  responses.
- **Tick selection:** `drainLearningTick` uses the additive read-only U1 port
  `listLearningTickProjects` (Active `Assisted`/`Autonomous`, excluding projects
  already analysed for the current ISO weekKey, plus total eligible count for
  deferred reporting) so projects beyond the first 20 are reached on later ticks;
  it passes each row's owner id into the owner-scoped analysis path and writes no
  project rows. The U7 runtime resolves owners through U1 `findProjectOwnerId`.
- **Open owner question carry-forward:** a later Ready week carries forward an
  unanswered three-failure `ownerInputRequired`/`ownerQuestion` from the latest
  open analysis row, so the question stays visible until the owner answers and no
  fourth plan is proposed. When the owner answers the carried-forward row,
  `recordOwnerAnswer` clears `ownerInputRequired` on all earlier open-question
  rows for that project in the same transaction, so the question cannot reappear
  in later weeks.
- **NotEnoughData provenance safety:** approval sync never attaches an Experiment
  to a `NotEnoughData` analysis; when no Ready analysis exists it creates a Ready
  provenance analysis with a free past weekKey (never colliding with current or
  future weekly runs) using an `onConflictDoNothing` insert (so a race conflict
  cannot abort the transaction) and only updates `experimentId` on a Ready row.
- **Logger redaction compatibility:** `src/shared/logger.ts` keeps the broad
  `key` secret-field redaction and allowlists only the two closed safe U7 fields
  `weekKey`/`patternKey`, so camelCase key names (`accessKey`, `privateKey`,
  `x-api-key`, `encryptionKey`, `signingKey`) remain masked.
- **Playbook lookup UUID guard:** `getPlaybookEntry` returns null for a non-UUID
  `entryId`, so retire/read routes answer `NOT_FOUND` (404) like other getters.

## Verification

- Exact unit command:
  `npx vitest run tests/learning tests/api/u7-learning.test.ts tests/api/u7-tick.test.ts`
  — **12 files, 92 tests passed** (PGlite, no live calls, no network fetch), after review-02 fixes.
- `npm run typecheck` — passed.
- `npm run lint` — 0 errors (only pre-existing warnings in other files).
- `npm run build` — passed; all `/api/learning/*` routes built.
- Affected existing suites spot-checked green: `tests/shared/units.test.ts`,
  `tests/project/repo.test.ts`, `tests/api/tick.test.ts`,
  `tests/api/plan-change.test.ts`, `tests/brain/ask.test.ts`,
  `tests/api/u3-brain.test.ts`, `tests/api/u5-tick.test.ts`,
  `tests/api/u6-tick.test.ts` — 75 tests passed.
- Full `npm run ci` unit checkpoint (coverage/browser E2E) is Build and
  Test/checkpoint's to run per Bolt 7; no coverage threshold was lowered.
