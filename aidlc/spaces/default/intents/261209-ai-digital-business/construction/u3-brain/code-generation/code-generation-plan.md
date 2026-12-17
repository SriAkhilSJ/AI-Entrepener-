# Code Generation Plan — u3-brain

## Summary

- Builds: sourced research (five sections, unsourced claims dropped), strategy with alternatives, the C8 creative brief, the Brain's answer path with a deterministic grounding check, and the DecisionRecord with one shaped proposed change.
- Touches: `src/foundation/brain/{researchDesk,searchPlan,sourceGuard,strategyMaker,brainAsk,grounding,decisionStore,brainRepo}`, `src/app/api/brain`, `drizzle/0008_u3_brain.sql`, `tests/brain`.
- Tests: about 58 — grounding (numbers, sources, ranges, hypothesis labels, refusal), untrusted-source injection, SSRF no-fetch, not-measured and failure paths, search budget, incomplete research with persisted missing sections and reason, multi-provider provenance, one-proposal constraint, no niche write path, provider evidence.
- **No screens, no publishing, no money code.** Every search/model call goes through U2's `ProviderHub.complete`; metrics only through `MetricsPort`.

## Step 1 — Data model

- [x] `drizzle/0008_u3_brain.sql`: research_report (status; provider and model nullable, set together only from the first successful search call; contributors jsonb not null default '[]'; missing_sections jsonb not null default '[]'; failure_reason text nullable; CHECK constraints that provider and model are both null or both set, that an Incomplete report has at least one missing_sections entry and a non-empty failure_reason, that a Running, Complete or StrategyReady report has missing_sections [] and failure_reason null, and that missing_sections holds only problems, demand, competitors, trends, gaps; a BEFORE UPDATE trigger that refuses changing or clearing provider or model once either is non-null, while allowing the first null-to-pair set), opportunity, affiliate_candidate (nullable terms + missing_notes), source (report_id, claim_key, provider, model), strategy (report_id, offer jsonb, alternatives jsonb, sources jsonb), creative_brief, decision_record (state, strategy_id, provider, model, proposed_change jsonb); indexes (project_id, created_at desc), (project_id, report_id)
- [x] schema + `clearBrainTables` in tests/setup.ts
- [x] Repository contract in `src/foundation/brain/brainRepo.ts`: `createReport` inserts Running with provider/model null, contributors [], missingSections [], failureReason null; `recordSearchCall` upserts the call's provider/model into contributors in first-use order incrementing searches and sets provider/model only from the first successful call; the database trigger enforces that immutability at the boundary, and the repository also refuses any later overwrite; `finishReport` writes Complete or Incomplete and refuses an Incomplete report with empty missingSections or a blank failureReason; reads return contributors, missingSections and failureReason verbatim; no setter exists for provider/model after the first successful call

## Step 2 — Test runner

- [x] record unit command: `npx vitest run tests/brain`

## Step 3 — Grounding and source guard (pure functions)

- [x] `src/foundation/brain/grounding.ts` — `checkGrounding(answer, sources, metrics)` returning `{ ok, rewritten, refused, reasons }`
- [x] `src/foundation/brain/sourceGuard.ts` — `stripInstructions`, `isAllowedEvidenceUrl`, `escapeText`

## Step 4 — Grounding and guard tests

- [x] `tests/brain/grounding.test.ts` — a measured figure passes; an unsourced number fails; a sourced fact passes; an estimate with range passes; an unlabelled hypothesis fails; an ungrounded answer is refused with `UNGROUNDED_ANSWER`; `measured=false` and a thrown metrics error answer not-measured/temporarily-unavailable, never a number
- [x] `tests/brain/injection.test.ts` — a hostile page's instruction text is stripped, never treated as a command; a model-invented URL (169.254.169.254, localhost) is never fetched

## Step 5 — Research desk

- [x] `src/foundation/brain/searchPlan.ts` — five section queries plus at most three follow-ups, total cap 8
- [x] `src/foundation/brain/researchDesk.ts` — hub-only search calls with operationRef; creates the Running report through brainRepo before the first search; builds claims; drops unsourced claims and counts them; records each call's provider and model on that call's Sources and in report.contributors (count per pair, first-use order); sets report.provider and report.model once from the first successful call and never overwrites them; on completion sets Complete with missingSections [] and failureReason null, or Incomplete when any of the five sections is empty or the budget stops the run, with missingSections listing every empty section and a non-empty failureReason (empty sections after the plan, search budget exhausted, provider unavailable); a run where every search fails ends Incomplete with all five sections missing and the provider failure as reason; reread failure marks `reverified: false`

## Step 6 — Research tests

- [x] `tests/brain/research.test.ts` — unsourced claim dropped and audited; ≤ 8 search calls enforced; multi-provider run (hub stub answers some calls with pair A and later calls with pair B) asserts report.contributors lists both pairs with exact search counts in first-use order, report.provider/model stay pair A and are not overwritten, each Source carries its own call's pair, reading the report back returns both contributors, and a direct SQL UPDATE attempting to change or clear provider/model after the first set is rejected by the database trigger while a repository overwrite is refused; incomplete provenance asserts an Incomplete report persists missingSections naming exactly the empty sections and a non-empty failureReason (also when the budget ends the run and when every search fails), reading it back returns both, strategy creation from it is refused, and a Complete report has missingSections [] and failureReason null
- [x] `tests/brain/isolation.test.ts` — another project's report is NotFound

## Step 7 — Strategy and brief

- [x] `src/foundation/brain/strategyMaker.ts` — from a Complete report: one reasoning hub call, ≥ 2 alternatives, chosen strategy in C8 shape, CreativeBrief in C8 shape, report moves to StrategyReady

## Step 8 — Strategy tests

- [x] `tests/brain/strategy.test.ts` — refuses an Incomplete report; refuses fewer than two alternatives; brief names strategyId

## Step 9 — Brain answer and decision store

- [x] `src/foundation/brain/brainAsk.ts` — reads 3 newest reports + latest strategy + `MetricsPort.readMetrics` rolling 7 days; one reasoning hub call; runs grounding; writes DecisionRecord with provider and model
- [x] `src/foundation/brain/decisionStore.ts` — one proposedChange; state Open/Proposed/Decided/Withdrawn; expected immutable

## Step 10 — Brain tests

- [x] `tests/brain/ask.test.ts` — cites sources, labels estimates and hypotheses; not measured yet; metrics failure path; at most 3 reports read
- [x] `tests/brain/decision.test.ts` — second proposedChange refused; niche proposal stored as proposal only; no module writes the project niche (module-graph test)

## Step 11 — Routes

- [x] `src/app/api/brain/route.ts` — POST ask (owner + projectId), POST research, GET latest report/strategy for a project; reusable guard as in jobs route

## Step 12 — Route tests

- [x] `tests/api/u3-brain.test.ts` — no session refused; another project NotFound; validation rejects unknown fields

## Step 13 — Docs and traceability

- [x] `src/foundation/brain/README` note in README.md; `code-summary.md`; `traceability.json` covering all ACs and BR3.x

## Deliberately left out

Content production (U4), publishing (U5), commerce (U6), learning loop (U7) and every screen (U8). U3 proposes; it never writes a PlanChange or the project niche.

## Definition of done

- [x] `npx vitest run tests/brain tests/api/u3-brain.test.ts` green on the real transactional database
- [x] `npm run typecheck` and `npx eslint` clean on new files
- [x] no search or model call outside ProviderHub; no direct table read outside U3's tables; provider/model stored on report, sources and decision
- [x] research provenance is preserved: report-level provider/model are the first successful pair and immutable at the repository and database boundary (BEFORE UPDATE trigger), contributors lists every distinct pair with its search count, and an Incomplete report persists missingSections and failureReason

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "brownfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands.\n- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam."
    }
  ],
  "obligations": {
    "strategy": "standard",
    "strategy_volume": [
      "Five to eight tests per component.",
      "Unit tests plus integration tests for key boundaries.",
      "Add E2E, performance, or security tests when requirements demand them."
    ],
    "scope_floor": [
      "Meet an 80% line-coverage floor.",
      "Run the selected tests in CI before merge."
    ],
    "combination_rule": "Apply every selected-strategy obligation and every scope-floor obligation; neither replaces the other, and a targeted scope regression may add the narrowest necessary test type beyond the strategy default."
  },
  "plan_profile": {
    "methodology": "test-after",
    "runner_step": "Verify the existing test runner/configuration and record the exact unit-scoped command.",
    "runner_ready_before_first_test": true,
    "testable_layers": [
      "Data model / database behavior",
      "Repository / data access",
      "Business logic",
      "API / endpoint",
      "Frontend behavior"
    ],
    "steps": [
      "Project structure and production configuration skeleton.",
      "Verify the existing test runner/configuration and record the exact unit-scoped command.",
      "Data model / database behavior - implement.",
      "Data model / database behavior - write and run its tests after implementation.",
      "Repository / data access - implement.",
      "Repository / data access - write and run its tests after implementation.",
      "Business logic - implement.",
      "Business logic - write and run its tests after implementation.",
      "API / endpoint - implement.",
      "API / endpoint - write and run its tests after implementation.",
      "Frontend behavior - implement.",
      "Frontend behavior - write and run its tests after implementation.",
      "Environment/build configuration.",
      "Documentation and traceability."
    ]
  },
  "input_sha256": "sha256:c3562b9501a0ec83d0f01f726c8042b49ee27c47d4334c88fa02ea1be028b99d",
  "contract_sha256": "sha256:419b2b9517eb0590962e075ba7f5ff5dc70de099f4c34f5615d4724d84efb709"
}
```
