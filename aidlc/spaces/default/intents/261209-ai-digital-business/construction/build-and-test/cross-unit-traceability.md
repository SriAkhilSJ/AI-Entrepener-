# Cross-Unit Traceability — Build and Test

## 1. Sensor result and verdict

- **Command:** `aidlc engine sensor-traceability --stage build-and-test` (run 2026-12-16 UTC after the traceability metadata corrections).
- **Sensor result:** `pass: true`, `uncovered: []`, `coverage` entries: **156** (FR: 61, NFR: 11, AC: 84).
- **Per-ID sensor coverage:** all 156 IDs report `covered: true` (built_in or through a covered AC, or not_applicable).
- **Hand-off integrity correction:** AC5.1.4 is classified in this stage record as **Deferred / Not Met** (owner U3 Brain; `u2-runtime` hand-off corrected) — not satisfied and not marked N/A as though implemented. The automated sensor still reports `covered: true` because u2-runtime recorded `not_applicable`; the Build and Test review does not treat that hand-off as proof. AC18.1.3 ownership was corrected in `u5-instagram` and `u6-commerce` code-generation traceability; the rerun sensor now lists their real test targets as `built_in`.
- **Verdict:** **Automated sensor coverage PASS; Build and Test recommendation: Approve with documented exception/Deferred item AC5.1.4.** AC5.1.4 is explicitly not met for v1 pending owner acceptance; all other requirements and acceptance criteria are covered.

## 2. Coverage rollup

| Category | IDs reported by sensor | Covered true | Uncovered in sensor | Review note |
|---|---|---|---|---|
| Functional requirements (FR) | 61 | 61 | 0 | all covered via built_in/through |
| Non-functional requirements (NFR) | 11 | 11 | 0 | all covered via built_in/through |
| Acceptance criteria (AC) | 84 | 84 | 0 | AC5.1.4 = Deferred / Not Met (hand-off; not built); AC18.1.3 = built_in u5/u6 tests (metadata corrected) |

All IDs trace to a source file or test listed in the per-ID table below; owning units and target files were resolved from each unit's `code-generation/traceability.json` and the sensor `built_in`/`through` links.

## 3. Findings and status corrections

### F1 — AC5.1.4: Deferred / Not Met — resumed 12-stage workflow is not built

- **Criterion:** AC5.1.4 — "Given a resumed run, then it continues from its stage in the 12-stage workflow without restarting completed work."
- **Status:** **Deferred / Not Met** (not satisfied; not N/A), owner **U3 Brain**, with the incorrect `u2-runtime` hand-off hand-record corrected in this Build and Test record.
- **Hand-off:** `u2-runtime` code-generation traceability marked AC5.1.4 `N/A` ("12-stage workflow is built in u3-brain"). No other unit's `traceability.json` claims AC5.1.4, and no `built_in` target exists in the sensor output.
- **What exists instead:** U3-mind `runOnce` runs as one job with retry/lease/idempotence; individual jobs/operations can retry, but this does not prove resuming an entire 12-stage business workflow from the correct stage while skipping completed work. Search of `src/` and `tests/` finds no 12-stage/resumed-workflow implementation or test.
- **Release impact:** accepted v1 limitation pending owner confirmation; this capability is not claimed as delivered in release notes. Follow-up: a separate implementation and test task in U3 Brain/U3 Mind to build and test whole-workflow resume if v1 scope requires it. Do not mark AC5.1.4 satisfied or N/A.
- **Gate recommendation:** approve Build and Test with AC5.1.4 documented as Deferred / Not Met; if whole-workflow resume is essential to v1, request changes and loop back to implement it before approval.

### F2 — AC18.1.3: ownership metadata corrected (implemented and tested by u5/u6)

- **Criterion:** AC18.1.3 — "Given a webhook, then an invalid signature is rejected and a replayed payment creates no second sale."
- **Correction made:** added AC18.1.3 as covered in `u5-instagram/code-generation/traceability.json` (`tests/instagram/webhook.test.ts` — invalid/missing signature rejected; event dedupe/atomic audit) and `u6-commerce/code-generation/traceability.json` (`tests/commerce/webhook.test.ts` — bad/missing signature 401; replayed payment creates one sale). Sensor rerun now reports `built_in` for both units.
- **Evidence:** `tests/instagram/webhook.test.ts`, `tests/commerce/webhook.test.ts`, `src/foundation/instagram/webhook.ts`, `src/foundation/commerce/webhook.ts`; all pass in the final suite. No duplicate tests added.

## 4. Per-ID coverage

Owning stage for all rows: `build-and-test` (implementation units named beside each target). "Files / tests" come from the unit traceability targets and sensor links; FR/NFR rows resolve through their AC links.

| ID | Covered | Owning Unit(s) | Target file(s) / tests | Sensor basis / note |
|---|---|---|---|---|
| FR1.1 | yes | u3-brain, u8-console, u1-foundation | src/foundation/brain/researchDesk.ts<br>src/app/api/console/projects/route.ts<br>src/foundation/connection/store.ts<br>src/foundation/project/repo.ts<br>src/foundation/console/validation.ts<br>src/foundation/brain/decisionStore.ts<br>src/components/console/islands.tsx<br>tests/e2e/console-portfolio.spec.ts<br>src/foundation/project/lifecycle.ts | through 9 AC link(s) |
| FR1.2 | yes | u1-foundation, u5-instagram, u6-commerce | src/foundation/auth/owner-session.ts<br>src/foundation/secret/store.ts<br>tests/instagram/webhook.test.ts<br>tests/commerce/webhook.test.ts<br>src/foundation/audit/writer.ts<br>src/foundation/db/tenancy.ts | through 5 AC link(s) |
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
| FR11.1 | yes | u1-foundation, u5-instagram, u6-commerce | src/foundation/auth/owner-session.ts<br>src/foundation/secret/store.ts<br>tests/instagram/webhook.test.ts<br>tests/commerce/webhook.test.ts<br>src/foundation/audit/writer.ts<br>src/foundation/db/tenancy.ts | through 5 AC link(s) |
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
| AC5.1.4 | Deferred / Not Met | u3-brain (u2-runtime hand-off corrected) | (none) | not built/tested; accepted v1 limitation pending owner confirmation; see F1 |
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
| AC18.1.3 | yes | u5-instagram, u6-commerce | tests/instagram/webhook.test.ts<br>tests/commerce/webhook.test.ts | built_in u5/u6 (ownership metadata corrected); see F2 |
| AC18.1.4 | yes | u1-foundation | src/foundation/audit/writer.ts | built_in |
| AC18.1.5 | yes | u1-foundation | src/foundation/db/tenancy.ts | built_in |
| AC19.1.1 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/api/ready.test.ts | built_in |
| AC19.1.2 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/api/health-timeout.test.ts | built_in |
| AC19.1.3 | yes | u8-console, u9-operations | tests/e2e/console-accessibility.spec.ts<br>tests/ops/ci-contract.test.ts | built_in |

## 5. Deferred / not-met register and release checklist

| Item | Status | Owner | Reason | Release impact | Follow-up |
|---|---|---|---|---|---|
| AC5.1.4 — resumed 12-stage workflow | **Deferred / Not Met** | U3 Brain (with U3 Mind) | No unit built or tested whole-workflow resume; u2-runtime N/A hand-off is not implementation proof | Must be listed in release notes as a v1 limitation; do not claim satisfied | Separate implementation + test task; loop back if owner requires it in v1 |
| AC18.1.3 — webhook signature/replay | Covered (metadata corrected) | U5 Instagram, U6 Commerce | u1 hand-off metadata gap; real implementation/tests exist | None | None |
| Live Meta/Instagram, Razorpay, model providers | Not run in CI by design | Owner | CI must not spend money/post publicly | Manual live checklist + owner qualification required before Go | `integration-test-instructions.md` §4, `docs/ops-runbook.md` |
| Render free-host cold start, production Postgres/ops secrets | Not exercised locally | Owner | No production credentials/remote env in local CI | Final release is conditional Go until owner evidence and approval | Deployment smoke/rollback and ops runbook |
