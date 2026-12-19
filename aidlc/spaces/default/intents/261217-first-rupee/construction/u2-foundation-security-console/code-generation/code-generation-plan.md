# Code Generation Plan — u2-foundation-security-console

## Summary

- Builds: Production implementation + tests for Foundation security/permission core (permission-mode entities, enforcement, token deletion, middleware exemption, edge auth boundaries), Runtime fail-closed cap/pause state + caps view, Console shell/sign-in/Settings screens, four-step setup gate, and shared UI components (SetupChecklistCard, SetupProgress, PermissionRequestCard, CapReachedBanner). Drizzle schema changes and migrations included.
- Touches: `src/foundation/db/u2-schema.ts` (new tables: permission_mode_settings, permission_requests, permission_grants, pause_states, spend_reservations), `src/middleware.ts` (PUBLIC_API exemption fix), `src/app/setup/setup-steps.tsx` (four-step setup), `src/components/console/` (new shared components), `src/foundation/auth/permission-mode.ts` (new), `src/foundation/ledger/pause-state.ts` (new), `src/app/api/console/settings/` (new routes), `drizzle/` (new migration), `tests/foundation/` (new test files), `tests/runtime/` (new test files), `tests/console/` (new test files), `tests/foundation/permission-mode-public-actions.test.ts` (new: INV-U2-1 boundary tests across all 4 modes)
- Tests: 45-70 tests covering permission modes, token deletion, middleware exemption, cap/pause fail-closed, setup gate, console accessibility, schema validation, INV-U2-1 public-action boundary across all 4 modes; 80% line coverage floor; no live external calls.

## Plan steps

### Step 1: Verify test runner and record unit-scoped command
- [ ] Step 1: Verify Vitest 3.2.7 runner/config; record exact unit-scoped command in `unit-test-instructions.md`.

### Step 2: Data model / database behavior
- [ ] Step 2a: Add `permissionModeSettings` table to `src/foundation/db/u2-schema.ts` (settingId, projectId, mode, grantedBy, grantedAt, expiresAt, scope, revokedAt).
- [ ] Step 2b: Add `permissionRequests` table (requestId, projectId, action, scope, status, requestedAt, decidedAt, decidedBy, expiresAt, outcome).
- [ ] Step 2c: Add `permissionGrants` table (grantId, projectId, requestId, action, scope, decision, grantedAt, expiresAt, consumedAt).
- [ ] Step 2d: Add `pauseStates` table (projectId, readable, paused, pauseReason, capState, dailyRemainingPaise, lifetimeRemainingPaise, spendUnknown, resetsAtIst).
- [ ] Step 2e: Add `spendReservations` table (reservationId, projectId, amountPaise, status, reservedAt, settledAt).
- [ ] Step 2f: Create Drizzle migration for new tables.
- [ ] Step 2g: Write schema validation tests.

### Step 3: Repository / data access
- [ ] Step 3a: Implement permission-mode repository (CRUD for PermissionModeSetting, PermissionRequest, PermissionGrant).
- [ ] Step 3b: Implement pause-state repository (read/write PauseState, fail-closed on unreadable).
- [ ] Step 3c: Implement spend-reservation repository (reserve, settle, release).
- [ ] Step 3d: Write repository tests.

### Step 4: Business logic
- [ ] Step 4a: Implement permission-mode enforcement (4 modes: No Permission, Ask Every Time, Allow Once, Allow Automatically; request lifecycle; grant consumption; 24h expiry; 30-day window for Allow Automatically).
- [ ] Step 4f: Implement INV-U2-1 enforcement: Allow Automatically mode must refuse public/customer-facing and money-related actions (publish, offer publish/unpublish, checkout activation, selling, payment processing) without individual owner approval, regardless of mode. Test across all 4 modes.
- [ ] Step 4b: Implement token deletion on disconnect/revocation (immediate, permanent, idempotent, audit without token).
- [ ] Step 4c: Implement fail-closed cap/pause state (unreadable → paused; no spend on ambiguity).
- [ ] Step 4d: Implement setup gate (four steps, done/pending, blocks until complete + permissions/caps saved + offer accepted).
- [ ] Step 4e: Write business logic tests (happy path + failure stubs).

### Step 5: Business logic tests
- [ ] Step 5: Write and run tests for permission modes, token deletion, cap/pause (happy path + failure stubs).
- [ ] Step 5b: Write and run INV-U2-1 boundary tests: verify Allow Automatically cannot authorize public/customer-facing or money-related actions without individual owner approval across all 4 permission modes.

### Step 6: API / endpoint
- [ ] Step 6a: Fix middleware PUBLIC_API exemption: add `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`, `/api/daily-cycle/tick`.
- [ ] Step 6b: Implement edge auth boundaries (owner session + same-origin for console writes; provider signature for webhooks; scheduler credential for ticks).
- [ ] Step 6c: Implement console settings routes (permission mode save, connection status, caps progress, setup steps).
- [ ] Step 6d: Implement setup gate API (blocks content generation/publish/payment until complete).
- [ ] Step 6e: Write contract/smoke tests for middleware exemption, edge auth, setup gate, caps view.

### Step 7: API / endpoint tests
- [ ] Step 7: Write and run seam contract tests (happy path + failure stubs).

### Step 8: Frontend behavior
- [ ] Step 8a: Implement four-step setup (replace two-step with four-step: Instagram professional account → Meta app → model API key → Razorpay).
- [ ] Step 8b: Implement shared UI components: SetupChecklistCard, SetupProgress, PermissionRequestCard, CapReachedBanner.
- [ ] Step 8c: Implement console shell, sign-in (/signin, email+password, no sign-up), Settings screen (/console/settings).
- [ ] Step 8d: Implement accessibility baseline (WCAG 2.1 AA, 44×44 touch targets, keyboard navigation, focus indicators, contrast 4.5:1/3:1).
- [ ] Step 8e: Write accessibility tests (axe scans, keyboard, contrast, touch targets).

### Step 9: Environment/build configuration
- [ ] Step 9: Verify `npm run ci` gate remains green; no new env vars or build config changes.

### Step 10: Documentation and traceability
- [ ] Step 10: Write `code-summary.md`, `source-manifest.json`, and `traceability.json`.

## Assumptions

None. U2 adds data-model elements (PermissionModeSetting, PermissionRequest, PermissionGrant, PauseState, SpendReservation) as specified in `entities.md`. All implementation is new for U2 (brownfield codebase lacks these). No upstream requirement, acceptance criterion or business rule is exceeded. No features from U3–U9 are included.

## Invariants

- **INV-U2-1:** Allow Automatically mode applies to internal, non-public actions only (research, insights, drafting, self-evaluation, analysis, playbook updates). It can NEVER authorize public/customer-facing or money-related actions (publish, offer publish/unpublish, checkout activation, selling, payment processing) without individual owner approval, regardless of permission mode. Public actions always require individual owner approval. This invariant is tested across all four permission modes (No Permission, Ask Every Time, Allow Once, Allow Automatically) to ensure no mode bypasses the public-approval fence.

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
