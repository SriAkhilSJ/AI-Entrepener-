# Code Generation Plan — u3-mind

## Summary

- Builds: the daily run, the drafts with their reasons, the weekly read, the playbook and the stop-loss.
- Touches: `src/foundation/mind/`, `src/app/weekly/`, `src/app/api/run/`, `tests/mind/`, and one migration.
- Tests: about 80 — the limits, every drop rule, the source allowlist, the one-gate analysis, the stop-loss, and the screen.

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "greenfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands."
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
    "runner_step": "Bootstrap the minimal test runner/configuration and record the exact unit-scoped command.",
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
      "Bootstrap the minimal test runner/configuration and record the exact unit-scoped command.",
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
  "input_sha256": "sha256:a7e6693a70f5e9e7b02e8a8422c387b929c36c970e15fdc457d03faf52e634db",
  "contract_sha256": "sha256:f6a78ccf58c826f8ac577c11cea89bf9042efaf56157ec0ec0e3607d585ed6a2"
}
```

## What this plan will not touch

The owner's four files, and u1's queue, rules, clock and settings beyond the calls its contracts already define (`enqueue`, `pause`, `usageSummary`, `factsSince`). A needed change inside u1 is reported, not made.

---

## Step 1 — Structure and configuration

- [x] `src/foundation/mind/` with the modules from `nfr-design/logical-components.md`
- [x] `.env.example` gains `MODEL_API_KEY`, `MODEL_ENDPOINT`, `MODEL_ID`, `SOURCE_ALLOWLIST`
- [x] `src/shared/env.ts` gains the model-key check (absent = the run fails with one sentence, the app still serves)

## Step 2 — Test runner for this unit

- [x] `tests/mind/stub-model.ts` — a recorded model client returning valid drafts, malformed output, and a timeout
- [x] `tests/mind/sources.fixture.ts` — recorded allowlisted and non-allowlisted responses
- [x] Confirm the existing `vitest.config.ts` covers `tests/mind/**`; record the exact commands

## Step 3 — Data model

- [x] `run`, `playbook_entry`, `weekly_analysis`, `plan_change`, `stop_loss_state` exactly as `entities.md` defines, with `weekly_analysis.weekStart` unique and the playbook's retire columns
- [x] `drizzle/0003_mind.sql` — additive only

## Step 4 — Data model tests

- [x] `tests/mind/schema.test.ts` — one analysis per week, the playbook's evidence array, the counter's single row

## Step 5 — Repository layer

- [x] `src/foundation/mind/store.ts` — runs, analyses, playbook entries, plan changes, the stop-loss row

## Step 6 — Repository tests

- [x] `tests/mind/store.test.ts` — re-running a week updates rather than duplicates; a retired entry is readable

## Step 7 — Business logic

- [x] `model/client.ts`, `model/prompt.ts`, `model/shapes.ts` — one interface, 45 s timeout, meter, no body logging
- [x] `angle.ts` — one basis, playbook entry or stated hypothesis
- [x] `drafts.ts` — ask, parse, drop rules (BR2.1–BR2.4), limits (BR1.1)
- [x] `image.ts` — SVG → JPEG, 1080×1350, under 2 MB, stored, returns `imageRef`
- [x] `weekly.ts` — gates, one bottleneck, sales first, baseline comparison, the change proposal
- [x] `playbook.ts` — uses, wins, confidence, retire
- [x] `stopLoss.ts` — the counter, `pause()` through C18, never `resume`
- [x] `run.ts` — pause → budget → facts → angle → drafts → checks → queue → record
- [x] `registration.ts` — registers `run` and `missed_run`

## Step 8 — Business logic tests

- [x] `tests/mind/run.test.ts` — pause first, budget refusal, nothing-today, defect on over-limit, hard stop
- [x] `tests/mind/drafts.test.ts` — every drop rule with a failing sample
- [x] `tests/mind/sources.test.ts` — allowlist, redirect, private IP, a link inside a comment
- [x] `tests/mind/weekly.test.ts` — one gate, sales first, worse-than-baseline
- [x] `tests/mind/playbook.test.ts` — confidence thresholds, retire
- [x] `tests/mind/stopLoss.test.ts` — four weeks, one count per week, owner-only resume
- [x] `tests/mind/budget.test.ts` — daily cap, lifetime cap mid-run

## Step 9 — API routes

- [x] `src/app/api/run/route.ts` — "Run now", owner session, same limits
- [x] `src/app/api/plan-change/route.ts` — revert proposal and niche change, queue items only

## Step 10 — API tests

- [x] `tests/api/run.test.ts` — 401 without a session, one run at a time
- [x] `tests/api/plan-change.test.ts` — a revert is proposed, never applied

## Step 11 — Frontend

- [x] `src/app/weekly/page.tsx` — sales first, the bottleneck, per-post table, the change, the last change's outcome
- [x] The pause summary with exactly two choices

## Step 12 — Frontend tests

- [x] `tests/e2e/weekly.spec.ts` — renders, keyboard order, axe WCAG 2.1 AA
- [x] `tests/e2e/paused.spec.ts` — the two choices, and that neither publishes anything

## Step 13 — Build configuration

- [x] CI gains the mind suites and the "no live model" guard
- [x] `npm run ci` green, coverage floor on the full suite

## Step 14 — Documentation and traceability

- [x] `traceability.json` — every AC to a file and a test
- [x] `README.md` gains the run, the weekly read and the stop-loss in plain words
- [x] Note anything built that no upstream artifact asked for

---

## Deliberately left out

Publishing (u2), making the product (u4), the dashboard (u5).
