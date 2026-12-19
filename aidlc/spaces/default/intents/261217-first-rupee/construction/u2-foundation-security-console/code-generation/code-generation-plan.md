# Code Generation Plan — u2-foundation-security-console

## Summary

- Builds: Tests and verification for Foundation security/permission core (permission modes, token deletion, middleware exemption, edge auth boundaries), Runtime fail-closed cap/pause state + caps view, Console shell/sign-in/Settings screens, and shared setup-gate/caps UI components (SetupChecklistCard, SetupProgress, PermissionRequestCard, CapReachedBanner). No new production source files — U2's implementation already exists in the brownfield codebase.
- Touches: `tests/foundation/permission-mode.test.ts` (new), `tests/foundation/token-deletion.test.ts` (new), `tests/foundation/middleware-exemption.test.ts` (new), `tests/runtime/cap-pause.test.ts` (new), `tests/console/setup-gate.test.ts` (new), `tests/console/settings.test.ts` (new), `tests/console/accessibility.test.ts` (new)
- Tests: 25-35 tests covering permission modes, token deletion, middleware exemption, cap/pause fail-closed, setup gate, console accessibility; 80% line coverage floor inherited; no live external calls.

## Plan steps

- [ ] Step 1: Verify the existing test runner/configuration and record the exact unit-scoped command in `unit-test-instructions.md`.
- [ ] Step 2: Data model / database behavior — PermissionModeSetting, PermissionRequest, PermissionGrant, PauseState, SpendReservation entities already exist in `src/foundation/db/schema.ts` and `u2-schema.ts`. Verify schema correctness; no new migrations needed.
- [ ] Step 3: Repository / data access — Permission mode repo, session store, secret store, project repo already exist. Verify through tests.
- [ ] Step 4: Business logic — Write tests for permission-mode enforcement (4 modes, request lifecycle, grant consumption, expiry), fail-closed cap/pause state, token deletion on disconnect/revocation, setup gate checks.
- [ ] Step 5: Business logic — Write and run tests for permission modes and cap/pause (happy path + failure stubs).
- [ ] Step 6: API / endpoint — Write contract/smoke tests for middleware PUBLIC_API exemption, edge auth boundaries (owner session + same-origin, provider signature, scheduler credential), setup gate blocking, caps view.
- [ ] Step 7: API / endpoint — Write and run seam contract tests (happy path + failure stubs).
- [ ] Step 8: Frontend behavior — Write accessibility tests for console shell, sign-in, Settings (WCAG 2.1 AA, 44×44 touch targets, keyboard navigation, focus indicators, contrast).
- [ ] Step 9: Environment/build configuration — Verify `npm run ci` gate remains green; no new env vars or build config changes.
- [ ] Step 10: Documentation and traceability — Write `code-summary.md`, `source-manifest.json`, and `traceability.json`.

## Assumptions

None. U2 adds no data-model elements beyond the entities already defined in `entities.md`. All implementation exists in the brownfield codebase; U2's code generation focuses on tests and verification. No upstream requirement, acceptance criterion or business rule is exceeded.

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "feature",
  "test_strategy": "standard",
  "project_type": "brownfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Methodology evidence**: the existing suite and CI gates were built alongside features; the owner affirmed test-after for the important paths, keeping the 80% coverage floor, no live external calls in tests, and existing tests green.\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands.\n- Keep the 80% coverage floor (Vitest thresholds: lines/statements/functions 80, branches 75).\n- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam.\n- The repo runs Playwright browser specs with axe accessibility scans against PGlite fixtures and runs the whole gate in CI (`npm run ci`: typecheck → lint → no-live guard → coverage → build → console budget → e2e → console timing)."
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
  "input_sha256": "sha256:7725006cb4253188b161574e9438e6b7dd799732cf0b6b9a6fc7e8b2c493d34a",
  "contract_sha256": "sha256:a9024974b8d305ac50365a55640f2607fa70deb362eaacd2f11d9c7a8248fdf4"
}
```
