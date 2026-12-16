# Cross-Unit Traceability — Build and Test

## 1. Sensor result and verdict

- **Command:** `aidlc engine sensor-traceability --stage build-and-test` (run 2026-12-16 UTC).
- **Sensor result:** `pass: true`, `uncovered: []`, `coverage` entries: **156** (FR: 61, NFR: 11, AC: 84).
- **Per-ID sensor coverage:** all 156 IDs report `covered: true` (built_in or through a covered AC, or not_applicable).
- **Hand-off integrity check (stage Step 10 requirement):** **1 uncovered handed-off criterion found — AC5.1.4** (see §3). The sensor counts it covered because u2-runtime recorded `not_applicable`; no unit built the 12-stage resumed-run workflow. AC18.1.3 is handed off from u1-foundation to u5-instagram/u6-commerce and is functionally built and tested there, though those units did not claim it in `traceability.json`.
- **Verdict:** **PASS for automated sensor coverage with 1 open hand-off finding for the approval gate.** This finding is surfaced to the owner at the Build and Test gate; it is not hidden as a green check. No other requirement or acceptance criterion is uncovered.

## 2. Coverage rollup

| Category | IDs reported by sensor | Covered true | Uncovered in sensor | Hand-off review note |
|---|---|---|---|---|
| Functional requirements (FR) | 61 | 61 | 0 | all covered via built_in/through |
| Non-functional requirements (NFR) | 11 | 11 | 0 | all covered via built_in/through |
| Acceptance criteria (AC) | 84 | 84 | 0 | AC5.1.4 uncovered hand-off; AC18.1.3 implemented by u5/u6 |

All IDs trace to a source file or test listed in the per-ID table below; owning units and target files were resolved from each unit's `code-generation/traceability.json` and the sensor `built_in`/`through` links.

## 3. Uncovered / hand-off findings

### F1 — AC5.1.4: resumed 12-stage workflow is not built (uncovered)

- **Criterion:** AC5.1.4 — "Given a resumed run, then it continues from its stage in the 12-stage workflow without restarting completed work."
- **Hand-off:** `u2-runtime` code-generation traceability marked AC5.1.4 `N/A` ("12-stage workflow is built in u3-brain"). No other unit's `traceability.json` claims AC5.1.4, and no `built_in` target exists in the sensor output.
- **What exists instead:** U3-mind `runOnce` runs as one job with retry/lease/idempotence; it does not model a 12-stage workflow or resume from a stage checkpoint. Search of `src/` and `tests/` finds no 12-stage/resumed-run implementation.
- **Impact:** an owner/system resumed long run would restart the single run flow rather than continue from an intermediate workflow stage. This is a functional gap inherited from the hand-off, not something Build and Test can fix by changing tests; the automated `npm run ci` gate is green because no test asserts this criterion and the sensor treats a unit `N/A` as not uncovered.
- **Owner decision at gate:** accept/defer AC5.1.4 as out of v1 scope, or request changes/loop-back to implement the resumable 12-stage workflow (estimated as a follow-up code-generation change in u3-brain/mind, not a one-line test fix).

### F2 — AC18.1.3: hand-off metadata gap only (implemented and tested)

- **Criterion:** AC18.1.3 — "Given a webhook, then an invalid signature is rejected and a replayed payment creates no second sale."
- **Hand-off:** `u1-foundation` recorded `N/A` ("webhook signatures are built in u5-instagram and u6-commerce"); neither u5-instagram nor u6-commerce lists AC18.1.3 in `traceability.json`.
- **Evidence it is actually covered:** `tests/instagram/webhook.test.ts` (invalid/missing signature refused; event dedupe/atomic audit), `tests/commerce/webhook.test.ts` (bad/missing signature 401; replayed payment creates one sale), `src/foundation/instagram/webhook.ts`, `src/foundation/commerce/webhook.ts`. These tests pass in the final suite.
- **Action:** traceability metadata should be updated in a follow-up (record AC18.1.3 against u5-instagram/u6-commerce); no runtime code gap found. Recommended verdict: covered by tests.

## 4. Per-ID coverage

Owning stage for all rows: `build-and-test` (implementation units named beside each target). "Files / tests" come from the unit traceability targets and sensor links; FR/NFR rows resolve through their AC links.

| ID | Covered | Owning Unit(s) | Target file(s) / tests | Sensor basis / note |
|---|---|---|---|---|
| FR1.1 | yes | u3-brain, u8-console, u1-foundation | src/foundation/brain/researchDesk.ts<br>src/app/api/console/projects/route.ts<br>src/foundation/connection/store.ts<br>src/foundation/project/repo.ts<br>src/foundation/console/validation.ts<br>src/foundation/brain/decisionStore.ts<br>src/components/console/islands.tsx<br>tests/e2e/console-portfolio.spec.ts<br>src/foundation/project/lifecycle.ts | through 9 AC link(s) |
| FR1.2 | yes | u1-foundation | src/foundation/auth/owner-session.ts<br>src/foundation/secret/store.ts<br>src/foundation/audit/writer.ts<br>src/foundation/db/tenancy.ts | through 5 AC link(s) |
| FR1.3 | yes | u1-foundation | src/foundation/project/lifecycle.ts | through 4 AC link(s) |
| FR1.4 | yes | u3-brain, u8-console, u1-foundation | src/foundation/brain/researchDesk.ts<br>src/app/api/console/projects/route.ts<br>src/foundation/connection/store.ts<br>src/foundation/project/repo.ts<br>src/foundation/console/validation.ts<br>src/foundation/brain/decisionStore.ts<br>src/components/console/islands.tsx<br>tests/e2e/console-portfolio.spec.ts | through 5 AC link(s) |
| FR2.1 | yes | u3-brain, u8-console, u1-foundation, u3-mind | src/foundation/brain/researchDesk.ts<br>src/app/api/console/projects/route.ts<br>src/foundation/connection/store.ts<br>src/foundation/project/repo.ts<br>src/foundation/console/validation.ts<br>src/foundation/brain/decisionStore.ts<br>src/components/console/islands.tsx<br>tests/e2e/console-portfolio.spec.ts<br>src/foundation/brain/grounding.ts<br>src/foundation/mind/run.ts<br>src/foundation/console/brainView.ts<br>src/foundation/mind/registration.ts<br>src/app/api/console/brain/ask/route.ts | through 9 AC link(s) |
| FR2.2 | yes | u3-brain, u3-mind, u8-console | src/foundation/brain/grounding.ts<br>src/foundation/mind/run.ts<br>src/foundation/console/brainView.ts<br>src/foundation/mind/registration.ts<br>src/app/api/console/brain/ask/route.ts<br>src/foundation/brain/decisionStore.ts | through 4 AC link(s) |
| FR2.3 | yes | u7-learning | src/foundation/learning/planChange.ts | built_in |
| FR2.4 | yes | u3-brain, u3-mind, u8-console | src/foundation/brain/grounding.ts<br>src/foundation/mind/run.ts<br>src/foundation/console/brainView.ts<br>src/foundation/mind/registration.ts<br>src/app/api/console/brain/ask/route.ts<br>src/foundation/brain/decisionStore.ts | through 4 AC link(s) |
| FR3.1 | yes | u2-runtime, u3-mind | src/foundation/jobs/runner.ts<br>src/foundation/mind/drafts.ts<br>src/foundation/ledger/ledger.ts | through 6 AC link(s) |
| FR3.2 | yes | u2-runtime, u3-mind | src/foundation/jobs/runner.ts<br>src/foundation/mind/drafts.ts<br>src/foundation/ledger/ledger.ts | through 6 AC link(s) |
| FR3.3 | yes | u2-runtime, u3-mind | src/foundation/jobs/runner.ts<br>src/foundation/mind/drafts.ts<br>src/foundation/ledger/ledger.ts | through 6 AC link(s) |
| FR3.4 | yes | u2-runtime, u3-mind | src/foundation/jobs/runner.ts<br>src/foundation/mind/drafts.ts<br>src/foundation/ledger/ledger.ts | through 6 AC link(s) |
| FR3.5 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| FR3.6 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| FR3.7 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| FR4.1 | yes | u3-brain | src/foundation/brain/researchDesk.ts<br>src/foundation/brain/strategyMaker.ts | through 4 AC link(s) |
| FR4.2 | yes | u3-brain | src/foundation/brain/researchDesk.ts<br>src/foundation/brain/strategyMaker.ts | through 4 AC link(s) |
| FR4.3 | yes | u3-brain | src/foundation/brain/researchDesk.ts<br>src/foundation/brain/strategyMaker.ts | through 4 AC link(s) |
| FR4.4 | yes | u3-brain | src/foundation/brain/researchDesk.ts<br>src/foundation/brain/strategyMaker.ts | through 4 AC link(s) |
| FR5.1 | yes | u2-voice, u4-content | src/foundation/voice/publish.ts<br>src/foundation/content/contentRepo.ts<br>src/foundation/voice/read.ts<br>src/foundation/content/renderService.ts<br>src/foundation/content/renderer.ts<br>src/foundation/content/evaluator.ts | through 4 AC link(s) |
| FR5.2 | yes | u2-voice, u4-content | src/foundation/voice/publish.ts<br>src/foundation/content/contentRepo.ts<br>src/foundation/voice/read.ts<br>src/foundation/content/renderService.ts<br>src/foundation/content/renderer.ts<br>src/foundation/content/evaluator.ts | through 4 AC link(s) |
| FR5.3 | yes | u2-voice, u4-content | src/foundation/voice/publish.ts<br>src/foundation/content/contentRepo.ts<br>src/foundation/voice/read.ts<br>src/foundation/content/renderService.ts<br>src/foundation/content/renderer.ts<br>src/foundation/content/evaluator.ts | through 4 AC link(s) |
| FR5.4 | yes | u2-voice, u4-content | src/foundation/voice/publish.ts<br>src/foundation/content/contentRepo.ts<br>src/foundation/voice/read.ts<br>src/foundation/content/renderService.ts<br>src/foundation/content/renderer.ts<br>src/foundation/content/evaluator.ts | through 4 AC link(s) |
| FR5.5 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/foundation/console/approvalsView.ts<br>src/app/api/console/decide/route.ts<br>tests/api/u8-console.test.ts | through 7 AC link(s) |
| FR6.1 | yes | u3-mind, u5-instagram, u1-foundation | src/foundation/mind/drafts.ts<br>src/foundation/instagram/publication.ts<br>src/foundation/connection/store.ts<br>src/foundation/instagram/connection.ts<br>src/foundation/instagram/insights.ts | through 4 AC link(s) |
| FR6.2 | yes | u3-mind, u5-instagram, u1-foundation | src/foundation/mind/drafts.ts<br>src/foundation/instagram/publication.ts<br>src/foundation/connection/store.ts<br>src/foundation/instagram/connection.ts<br>src/foundation/instagram/insights.ts | through 4 AC link(s) |
| FR6.3 | yes | u3-mind, u5-instagram, u1-foundation | src/foundation/mind/drafts.ts<br>src/foundation/instagram/publication.ts<br>src/foundation/connection/store.ts<br>src/foundation/instagram/connection.ts<br>src/foundation/instagram/insights.ts | through 4 AC link(s) |
| FR6.4 | yes | u3-mind, u5-instagram, u1-foundation, u4-shop, u6-commerce | src/foundation/mind/drafts.ts<br>src/foundation/instagram/publication.ts<br>src/foundation/connection/store.ts<br>src/foundation/instagram/connection.ts<br>src/foundation/instagram/insights.ts<br>src/foundation/shop/delivery.ts<br>src/foundation/instagram/dm.ts<br>src/foundation/commerce/listing.ts<br>src/foundation/shop/provider/signature.ts<br>src/foundation/commerce/outbox.ts | through 6 AC link(s) |
| FR6.5 | yes | u3-mind, u5-instagram, u1-foundation | src/foundation/mind/drafts.ts<br>src/foundation/instagram/publication.ts<br>src/foundation/connection/store.ts<br>src/foundation/instagram/connection.ts<br>src/foundation/instagram/insights.ts | through 4 AC link(s) |
| FR7.1 | yes | u5-face, u6-commerce, u8-console, u2-runtime | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 7 AC link(s) |
| FR7.2 | yes | u4-content, u8-console, u5-face, u6-commerce, u2-runtime | src/foundation/content/reviewDesk.ts<br>src/foundation/console/approvalsView.ts<br>src/app/api/console/decide/route.ts<br>tests/api/u8-console.test.ts<br>src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 14 AC link(s) |
| FR7.3 | yes | u5-face, u6-commerce, u8-console, u2-runtime | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 7 AC link(s) |
| FR7.4 | yes | u5-face, u6-commerce, u8-console, u2-runtime | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 7 AC link(s) |
| FR7.5 | yes | u5-face, u6-commerce, u8-console, u2-runtime | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 7 AC link(s) |
| FR7.6 | yes | u5-face, u6-commerce, u8-console, u2-runtime | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 7 AC link(s) |
| FR7.7 | yes | u5-face, u6-commerce, u8-console, u2-runtime | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts<br>src/foundation/commerce/checkout.ts<br>src/foundation/commerce/delivery.ts<br>src/foundation/commerce/refund.ts<br>src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/privacy.ts | through 7 AC link(s) |
| FR7.8 | yes | u4-shop, u5-instagram, u6-commerce | src/foundation/shop/delivery.ts<br>src/foundation/instagram/dm.ts<br>src/foundation/commerce/listing.ts<br>src/foundation/shop/provider/signature.ts<br>src/foundation/commerce/outbox.ts | through 2 AC link(s) |
| FR8.1 | yes | u2-voice, u8-console, u2-runtime, u5-face | src/foundation/voice/publish.ts<br>src/foundation/console/portfolioView.ts<br>tests/console/view-builders.test.ts<br>src/foundation/ledger/ledger.ts<br>src/app/blocks.tsx<br>src/foundation/commerce/readModels.ts<br>src/foundation/learning/readModels.ts<br>src/foundation/console/projectView.ts<br>src/foundation/console/settingsView.ts | through 9 AC link(s) |
| FR8.2 | yes | u2-runtime, u5-face, u8-console | src/foundation/ledger/ledger.ts<br>src/app/blocks.tsx<br>src/foundation/commerce/readModels.ts<br>src/foundation/learning/readModels.ts<br>src/foundation/console/portfolioView.ts<br>src/foundation/console/projectView.ts<br>src/foundation/console/settingsView.ts | through 5 AC link(s) |
| FR8.3 | yes | u2-runtime, u5-face, u8-console | src/foundation/ledger/ledger.ts<br>src/app/blocks.tsx<br>src/foundation/commerce/readModels.ts<br>src/foundation/learning/readModels.ts<br>src/foundation/console/portfolioView.ts<br>src/foundation/console/projectView.ts<br>src/foundation/console/settingsView.ts | through 5 AC link(s) |
| FR8.4 | yes | u2-runtime, u3-mind, u5-face, u8-console | src/foundation/jobs/runner.ts<br>src/foundation/mind/drafts.ts<br>src/foundation/ledger/ledger.ts<br>src/app/blocks.tsx<br>src/foundation/commerce/readModels.ts<br>src/foundation/learning/readModels.ts<br>src/foundation/console/portfolioView.ts<br>src/foundation/console/projectView.ts<br>src/foundation/console/settingsView.ts | through 11 AC link(s) |
| FR8.5 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| FR8.6 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| FR8.7 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| FR9.1 | yes | u7-learning | src/foundation/learning/metricsVault.ts | built_in |
| FR9.2 | yes | u7-learning | src/foundation/learning/planChange.ts | built_in |
| FR9.3 | yes | u7-learning | src/foundation/learning/tick.ts | built_in |
| FR10.1 | yes | u5-face | src/app/blocks.tsx | built_in |
| FR10.2 | yes | u5-face | src/foundation/facts/fold.ts | built_in |
| FR10.3 | yes | u5-face | src/foundation/facts/fold.ts | built_in |
| FR10.4 | yes | u5-face | src/foundation/face/dashboard.ts | built_in |
| FR10.5 | yes | u5-face | src/app/page.tsx | built_in |
| FR10.6 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/foundation/console/approvalsView.ts<br>src/app/api/console/decide/route.ts<br>tests/api/u8-console.test.ts | through 7 AC link(s) |
| FR11.1 | yes | u1-foundation | src/foundation/auth/owner-session.ts<br>src/foundation/secret/store.ts<br>src/foundation/audit/writer.ts<br>src/foundation/db/tenancy.ts | through 5 AC link(s) |
| FR11.2 | yes | u5-face, u7-learning | src/app/blocks.tsx<br>src/foundation/learning/repo.ts | built_in |
| FR11.3 | yes | u7-learning | src/foundation/learning/errors.ts | built_in |
| FR11.4 | yes | u7-learning | src/foundation/learning/validation.ts | built_in |
| FR11.5 | yes | u7-learning | src/foundation/learning/tick.ts | built_in |
| FR12.1 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/api/ready.test.ts<br>tests/api/health-timeout.test.ts<br>tests/ops/ci-contract.test.ts | through 3 AC link(s) |
| FR12.2 | yes | u9-operations, u1-foundation | tests/ops/exporter.test.ts<br>tests/ops/restore.test.ts<br>src/foundation/recovery/snapshot.ts<br>tests/ops/drill.test.ts<br>tests/ops/backup.test.ts | through 4 AC link(s) |
| FR12.3 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/api/ready.test.ts<br>tests/api/health-timeout.test.ts<br>tests/ops/ci-contract.test.ts | through 3 AC link(s) |
| NFR1 | yes | n/a | n/a | through 14 AC link(s) |
| NFR2 | yes | n/a | n/a | through 12 AC link(s) |
| NFR3 | yes | n/a | n/a | through 22 AC link(s) |
| NFR4 | yes | n/a | n/a | through 18 AC link(s) |
| NFR5 | yes | n/a | n/a | through 4 AC link(s) |
| NFR6 | yes | n/a | n/a | through 4 AC link(s) |
| NFR7 | yes | n/a | n/a | through 10 AC link(s) |
| NFR8 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| NFR9 | yes | u9-operations, u1-foundation | tests/ops/exporter.test.ts<br>tests/ops/restore.test.ts<br>src/foundation/recovery/snapshot.ts<br>tests/ops/drill.test.ts<br>tests/ops/backup.test.ts | through 4 AC link(s) |
| NFR10 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts<br>src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts<br>tests/console/overcap-execution.test.ts | through 4 AC link(s) |
| NFR11 | yes | n/a | n/a | through 5 AC link(s) |
| AC1.1.1 | yes | u3-brain, u8-console | src/foundation/brain/researchDesk.ts<br>src/app/api/console/projects/route.ts | built_in |
| AC1.1.2 | yes | u1-foundation, u8-console | src/foundation/connection/store.ts<br>src/app/api/console/projects/route.ts | built_in |
| AC1.1.3 | yes | u1-foundation, u8-console | src/foundation/project/repo.ts<br>src/foundation/console/validation.ts | built_in |
| AC1.1.4 | yes | u3-brain, u8-console | src/foundation/brain/decisionStore.ts<br>src/components/console/islands.tsx | built_in |
| AC1.1.5 | yes | u1-foundation, u8-console | src/foundation/project/repo.ts<br>tests/e2e/console-portfolio.spec.ts | built_in |
| AC2.1.1 | yes | u2-voice, u8-console | src/foundation/voice/publish.ts<br>src/foundation/console/portfolioView.ts | built_in |
| AC2.1.2 | yes | u8-console | src/foundation/console/portfolioView.ts | built_in |
| AC2.1.3 | yes | u8-console | src/foundation/console/portfolioView.ts | built_in |
| AC2.1.4 | yes | u8-console | tests/console/view-builders.test.ts | built_in |
| AC3.1.1 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/foundation/console/approvalsView.ts | built_in |
| AC3.1.2 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/foundation/console/approvalsView.ts | built_in |
| AC3.1.3 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/app/api/console/decide/route.ts | built_in |
| AC3.1.4 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/app/api/console/decide/route.ts | built_in |
| AC3.1.5 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/app/api/console/decide/route.ts | built_in |
| AC3.1.6 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>src/foundation/console/approvalsView.ts | built_in |
| AC3.1.7 | yes | u4-content, u8-console | src/foundation/content/reviewDesk.ts<br>tests/api/u8-console.test.ts | built_in |
| AC4.1.1 | yes | u3-brain, u3-mind, u8-console | src/foundation/brain/grounding.ts<br>src/foundation/mind/run.ts<br>src/foundation/console/brainView.ts | built_in |
| AC4.1.2 | yes | u3-brain, u3-mind, u8-console | src/foundation/brain/grounding.ts<br>src/foundation/mind/registration.ts<br>src/app/api/console/brain/ask/route.ts | built_in |
| AC4.1.3 | yes | u3-brain, u8-console | src/foundation/brain/grounding.ts<br>src/foundation/console/brainView.ts | built_in |
| AC4.1.4 | yes | u3-brain, u8-console | src/foundation/brain/decisionStore.ts<br>src/foundation/console/brainView.ts | built_in |
| AC5.1.1 | yes | u2-runtime, u3-mind | src/foundation/jobs/runner.ts<br>src/foundation/mind/drafts.ts | built_in |
| AC5.1.2 | yes | u2-runtime | src/foundation/jobs/runner.ts | built_in |
| AC5.1.3 | yes | u2-runtime | src/foundation/ledger/ledger.ts | built_in |
| AC5.1.4 | UNCOVERED (hand-off) | u2-runtime -> u3-brain (none built) | (none) | hand-off only; see F1 |
| AC5.1.5 | yes | u2-runtime | src/foundation/ledger/ledger.ts | built_in |
| AC5.1.6 | yes | u2-runtime | src/foundation/ledger/ledger.ts | built_in |
| AC6.1.1 | yes | u3-brain | src/foundation/brain/researchDesk.ts | built_in |
| AC6.1.2 | yes | u3-brain | src/foundation/brain/researchDesk.ts | built_in |
| AC6.1.3 | yes | u3-brain | src/foundation/brain/researchDesk.ts | built_in |
| AC6.1.4 | yes | u3-brain | src/foundation/brain/strategyMaker.ts | built_in |
| AC7.1.1 | yes | u2-voice, u4-content | src/foundation/voice/publish.ts<br>src/foundation/content/contentRepo.ts | built_in |
| AC7.1.2 | yes | u2-voice, u4-content | src/foundation/voice/read.ts<br>src/foundation/content/renderService.ts | built_in |
| AC7.1.3 | yes | u2-voice, u4-content | src/foundation/voice/publish.ts<br>src/foundation/content/renderer.ts | built_in |
| AC7.1.4 | yes | u4-content | src/foundation/content/evaluator.ts | built_in |
| AC8.1.1 | yes | u3-mind, u5-instagram | src/foundation/mind/drafts.ts<br>src/foundation/instagram/publication.ts | built_in |
| AC8.1.2 | yes | u5-instagram | src/foundation/instagram/publication.ts | built_in |
| AC8.1.3 | yes | u1-foundation, u5-instagram | src/foundation/connection/store.ts<br>src/foundation/instagram/connection.ts | built_in |
| AC8.1.4 | yes | u5-instagram | src/foundation/instagram/insights.ts | built_in |
| AC9.1.1 | yes | u4-shop, u5-instagram, u6-commerce | src/foundation/shop/delivery.ts<br>src/foundation/instagram/dm.ts<br>src/foundation/commerce/listing.ts | built_in |
| AC9.1.2 | yes | u4-shop, u5-instagram, u6-commerce | src/foundation/shop/provider/signature.ts<br>src/foundation/instagram/dm.ts<br>src/foundation/commerce/outbox.ts | built_in |
| AC10.1.1 | yes | u5-face, u6-commerce, u8-console | src/app/blocks.tsx<br>src/foundation/commerce/listing.ts<br>src/foundation/commerce/readModels.ts | built_in |
| AC10.1.2 | yes | u6-commerce | src/foundation/commerce/checkout.ts | built_in |
| AC10.1.3 | yes | u6-commerce, u8-console | src/foundation/commerce/delivery.ts<br>src/foundation/commerce/readModels.ts | built_in |
| AC10.1.4 | yes | u6-commerce, u8-console | src/foundation/commerce/refund.ts<br>src/foundation/commerce/readModels.ts | built_in |
| AC10.1.5 | yes | u2-runtime, u6-commerce, u8-console | src/foundation/media/store.ts<br>src/foundation/commerce/affiliate.ts<br>src/foundation/commerce/readModels.ts | built_in |
| AC10.1.6 | yes | u6-commerce, u8-console | src/foundation/commerce/contentDeal.ts<br>src/foundation/commerce/readModels.ts | built_in |
| AC10.1.7 | yes | u6-commerce, u8-console | src/foundation/commerce/privacy.ts<br>src/foundation/commerce/readModels.ts | built_in |
| AC11.1.1 | yes | u2-runtime, u5-face, u8-console | src/foundation/ledger/ledger.ts<br>src/app/blocks.tsx<br>src/foundation/commerce/readModels.ts | built_in |
| AC11.1.2 | yes | u8-console | src/foundation/learning/readModels.ts | built_in |
| AC11.1.3 | yes | u2-runtime, u8-console | src/foundation/ledger/ledger.ts<br>src/foundation/console/portfolioView.ts | built_in |
| AC11.1.4 | yes | u2-runtime, u8-console | src/foundation/ledger/ledger.ts<br>src/foundation/console/projectView.ts | built_in |
| AC11.1.5 | yes | u8-console | src/foundation/console/settingsView.ts | built_in |
| AC12.1.1 | yes | u3-mind, u7-learning | src/foundation/mind/drafts.ts<br>src/foundation/learning/weeklyAnalysis.ts | built_in |
| AC12.1.2 | yes | u7-learning | src/foundation/learning/playbook.ts | built_in |
| AC12.1.3 | yes | u7-learning | src/foundation/learning/weeklyAnalysis.ts | built_in |
| AC12.1.4 | yes | u7-learning | src/foundation/learning/planChange.ts | built_in |
| AC13.1.1 | yes | u2-voice, u7-learning, u8-console | src/foundation/voice/read.ts<br>src/foundation/learning/weeklyAnalysis.ts<br>src/app/api/console/settings/route.ts | built_in |
| AC13.1.2 | yes | u7-learning, u8-console | src/foundation/learning/planChange.ts<br>src/foundation/project/repo.ts | built_in |
| AC13.1.3 | yes | u7-learning, u8-console | src/foundation/learning/planChange.ts<br>src/components/console/islands.tsx | built_in |
| AC14.1.1 | yes | u3-mind, u6-commerce | src/foundation/mind/weekly.ts<br>src/foundation/commerce/privacy.ts | built_in |
| AC14.1.2 | yes | u3-mind, u6-commerce | src/foundation/mind/weekly.ts<br>src/foundation/commerce/privacy.ts | built_in |
| AC14.1.3 | yes | u1-foundation, u6-commerce | src/foundation/secret/store.ts<br>src/foundation/commerce/retention.ts | built_in |
| AC14.1.4 | yes | u6-commerce | src/foundation/commerce/privacy.ts | built_in |
| AC14.1.5 | yes | u6-commerce | src/foundation/commerce/retention.ts | built_in |
| AC15.1.1 | yes | u2-runtime, u5-face, u8-console | src/foundation/provider/selection.ts<br>src/foundation/face/export.ts<br>src/foundation/provider/operations.ts | built_in |
| AC15.1.2 | yes | u2-runtime, u8-console | src/foundation/ledger/ledger.ts<br>src/foundation/provider/operations.ts | built_in |
| AC15.1.3 | yes | u2-runtime, u8-console | src/foundation/ledger/ledger.ts<br>src/foundation/provider/hub.ts | built_in |
| AC15.1.4 | yes | u2-runtime, u8-console | src/foundation/provider/selection.ts<br>tests/console/overcap-execution.test.ts | built_in |
| AC16.1.1 | yes | u9-operations | tests/ops/exporter.test.ts | built_in |
| AC16.1.2 | yes | u9-operations | tests/ops/restore.test.ts | built_in |
| AC16.1.3 | yes | u1-foundation, u9-operations | src/foundation/recovery/snapshot.ts<br>tests/ops/drill.test.ts | built_in |
| AC16.1.4 | yes | u1-foundation, u9-operations | src/foundation/recovery/snapshot.ts<br>tests/ops/backup.test.ts | built_in |
| AC17.1.1 | yes | u1-foundation | src/foundation/project/lifecycle.ts | built_in |
| AC17.1.2 | yes | u1-foundation | src/foundation/project/lifecycle.ts | built_in |
| AC17.1.3 | yes | u1-foundation | src/foundation/project/lifecycle.ts | built_in |
| AC17.1.4 | yes | u1-foundation | src/foundation/project/lifecycle.ts | built_in |
| AC18.1.1 | yes | u1-foundation | src/foundation/auth/owner-session.ts | built_in |
| AC18.1.2 | yes | u1-foundation | src/foundation/secret/store.ts | built_in |
| AC18.1.3 | yes (via u5/u6 tests) | u5-instagram, u6-commerce | src/foundation/instagram/webhook.ts, src/foundation/commerce/webhook.ts; tests/instagram/webhook.test.ts, tests/commerce/webhook.test.ts | u1 hand-off; implementation+tests exist; metadata claim missing; see F2 |
| AC18.1.4 | yes | u1-foundation | src/foundation/audit/writer.ts | built_in |
| AC18.1.5 | yes | u1-foundation | src/foundation/db/tenancy.ts | built_in |
| AC19.1.1 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/api/ready.test.ts | built_in |
| AC19.1.2 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/api/health-timeout.test.ts | built_in |
| AC19.1.3 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/ops/ci-contract.test.ts | built_in |
