# Units Generation — Story Map

## Sources

- [stories] `inception/user-stories/stories.md` (31 stories, US1.1–US9.1)
- [unit-of-work] `inception/units-generation/unit-of-work.md`
- [dependency DAG] `inception/units-generation/unit-of-work-dependency.md`
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`

## Story-to-unit map

All units are `service` units (shared single monolith deployable), so every story row reaches its screen/command through its named implementing unit(s); no `Reached through` exception is required.

| Story | Units | Directories |
|---|---|---|
| US1.1 | U2; U4 | u2-foundation-security-console; u4-content-referral-approval |
| US1.2 | U2; U5 | u2-foundation-security-console; u5-instagram-publish-insights |
| US1.3 | U2 | u2-foundation-security-console |
| US1.4 | U1; U2; U3; U4; U5; U6; U7 | u1-loop-skeleton; u2-foundation-security-console; u3-research-offer-studio; u4-content-referral-approval; u5-instagram-publish-insights; u6-commerce-referral-delivery-evidence; u7-learning-playbook-suggestion-verdict |
| US1.5 | U2; U4; U5; U6; U9 | u2-foundation-security-console; u4-content-referral-approval; u5-instagram-publish-insights; u6-commerce-referral-delivery-evidence; u9-scheduler-operations |
| US2.1 | U3 | u3-research-offer-studio |
| US2.2 | U3; U6 | u3-research-offer-studio; u6-commerce-referral-delivery-evidence |
| US2.3 | U3; U6 | u3-research-offer-studio; u6-commerce-referral-delivery-evidence |
| US3.1 | U4 | u4-content-referral-approval |
| US3.2 | U4 | u4-content-referral-approval |
| US3.3 | U4 | u4-content-referral-approval |
| US3.4 | U4 | u4-content-referral-approval |
| US4.1 | U4 | u4-content-referral-approval |
| US4.2 | U2; U3; U4; U5; U7 | u2-foundation-security-console; u3-research-offer-studio; u4-content-referral-approval; u5-instagram-publish-insights; u7-learning-playbook-suggestion-verdict |
| US4.3 | U2; U4 | u2-foundation-security-console; u4-content-referral-approval |
| US4.4 | U4 | u4-content-referral-approval |
| US4.5 | U2; U3; U4; U6; U7 | u2-foundation-security-console; u3-research-offer-studio; u4-content-referral-approval; u6-commerce-referral-delivery-evidence; u7-learning-playbook-suggestion-verdict |
| US5.1 | U2; U4; U5 | u2-foundation-security-console; u4-content-referral-approval; u5-instagram-publish-insights |
| US5.2 | U5; U6; U7 | u5-instagram-publish-insights; u6-commerce-referral-delivery-evidence; u7-learning-playbook-suggestion-verdict |
| US5.3 | U4; U5; U6 | u4-content-referral-approval; u5-instagram-publish-insights; u6-commerce-referral-delivery-evidence |
| US5.4 | U2; U5; U6 | u2-foundation-security-console; u5-instagram-publish-insights; u6-commerce-referral-delivery-evidence |
| US6.1 | U3; U6 | u3-research-offer-studio; u6-commerce-referral-delivery-evidence |
| US6.2 | U6 | u6-commerce-referral-delivery-evidence |
| US6.3 | U6 | u6-commerce-referral-delivery-evidence |
| US6.4 | U6; U7 | u6-commerce-referral-delivery-evidence; u7-learning-playbook-suggestion-verdict |
| US7.1 | U4; U7 | u4-content-referral-approval; u7-learning-playbook-suggestion-verdict |
| US7.2 | U6; U7 | u6-commerce-referral-delivery-evidence; u7-learning-playbook-suggestion-verdict |
| US7.3 | U7 | u7-learning-playbook-suggestion-verdict |
| US8.1 | U2; U6 | u2-foundation-security-console; u6-commerce-referral-delivery-evidence |
| US8.2 | U2; U6 | u2-foundation-security-console; u6-commerce-referral-delivery-evidence |
| US9.1 | U8; U9 | u8-daily-cycle-orchestrator; u9-scheduler-operations |

## Screen, control and command coverage

| Refined-mockup screen / control / command | Implementing Unit |
|---|---|
| Sign-in `/signin` (Email+Password, single owner, lands `/console/approvals`, no sign-up) | U2 |
| Queue `/console/approvals` screen, filters Pending/Approved/Rejected, `ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `RequestDraftButton`, `PublishFailureCard` | U4 |
| `PermissionRequestCard` on Queue | U2 (card) rendered with Queue by U4 |
| `SetupChecklistCard` on Queue first-run and Settings, `SetupProgress` on Dashboard and Settings | U2 (components; Settings rendering) rendered by U4 (Queue) and U6 (Dashboard) |
| Dashboard `/console/projects/[projectId]` (screen composition, 30-day window, activity summary) with `CapReachedBanner` sole host + `SetupProgress`/caps view | U6 (screen) + U2 (components/caps DTO) + U7 (learning/window DTO) |
| Research & Offer `/console/projects/[projectId]/brain` (cited research, `OfferDecisionCard`, `PublishOfferDialog`, `UnpublishOfferDialog`, Propose another) | U3 |
| Published & Metrics `/console/projects/[projectId]/studio` — `MetricsCard`, `SuggestionSlot`, `VerdictPanel` | U7 |
| Published & Metrics — `EvidenceConfirmationPanel`, `DeliveryFailureAlert`, `DeliveryPendingRow` and `[Resend download link]` recovery control | U6 |
| Playbook `/console/projects/[projectId]/brain` read-only learning view (`PlaybookEntry`, next-experiment entry) | U7 |
| Settings `/console/settings` (`PermissionModeForm`, connections incl. insights permission, caps progress) | U2 |
| Product-file upload/approval `/console/projects/[projectId]/studio` (`ProductFileVersionPanel`) | U3 |
| Buyer product page `/buy/[token]` (`coming soon`/pay/paying/success+delivery ready/failed states, referral attribution note) | U6 |
| Referral entry `/go` (`ReferralEntryForm` incl. `[Continue without a code]`) | U6 |
| Referral click-out `/go/[token]` (click-out record only; no UI) | U6 |
| Daily 09:00 IST scheduler invocation/route `/api/daily-cycle/tick`/operational integration | U9 (ingress/schedule/route; U2 PUBLIC_API exemption includes `/api/daily-cycle/tick`) + U8 (execution logic) |

## Implementation order within each unit

These are intra-unit build sequences only; no cross-unit economic order is implied (Delivery Planning decides that).

- **U1 `u1-loop-skeleton`:** (1) shared integration fixtures/contract test harness; (2) wiring seams across Foundation/Runtime/ContentStudio/InstagramChannel/Commerce/Learning/Console with stubs; (3) minimal happy-path integration test (setup gate → offer acceptance → draft/self-eval/approval → publish/referral code → metrics → paid transaction/evidence); (4) contract tests asserting seams for later units.
- **U2 `u2-foundation-security-console`:** (1) Foundation permission-mode entities/migration + check contract; (2) token deletion trigger/confirmation + audit; (3) middleware PUBLIC_API exemption (incl. `/api/daily-cycle/tick`) + edge auth boundaries; (4) Runtime fail-closed cap/pause state + caps view; (5) Console shell/sign-in/Settings (incl. ordered four setup steps when connections incomplete) + U2 components `PermissionModeForm`, `PermissionRequestCard`, `CapReachedBanner`, `SetupChecklistCard`, `SetupProgress` (Dashboard composition owned by U6); (6) accessibility/axe tests.
- **U3 `u3-research-offer-studio`:** (1) Brain research/decision/offer reasoning data; (2) Commerce Offer publish/unpublish state machine + audit/approval; (3) ProductFileVersion metadata/approval + MediaStore reference; (4) Research & Offer/Studio UI components (`OfferDecisionCard`, publish/unpublish dialogs, `ProductFileVersionPanel`); (5) accessibility/axe + tests.
- **U4 `u4-content-referral-approval`:** (1) proposal creation/types + ReferralCode generation/embedding; (2) self-evaluation rules/quality fail-closed + failure checks; (3) approval/edit/reject transitions + version/hash binding; (4) Request Draft limits + actual draft request; (5) apply accepted suggestion/change from U7 to subsequent draft proposals via accepted-change contract; (6) audit entries without secrets via U2 audit writer for edits and owner-requested drafts; (7) Queue screen/components (`ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `RequestDraftButton`, `PublishFailureCard`, filters) incl. rendering U2's `SetupChecklistCard` and withholding proposals until setup gate passes; (8) accessibility/axe + tests.
- **U5 `u5-instagram-publish-insights`:** (1) OAuth connection/connection guard incl. manage_insights; (2) publish flow idempotency/reconciliation/limits/failures + pre-publish gate; (3) insights collection/fail-clear/not-yet-measured facts; (4) webhook HMAC/dedupe; (5) stub-seam tests.
- **U6 `u6-commerce-referral-delivery-evidence`:** (1) referral validation `/go` + `/go/[token]` click-out + attribution token; (2) buyer pages `/go` (`ReferralEntryForm`) and `/buy/[token]` states incl. `ReferralAttributionNote`; (3) checkout/payment webhook/refund/delivery grants/retry incl. `DeliveryPendingRow`/`[Resend download link]`; (4) privacy/retention/erasure + manual process criteria; (5) OwnerConfirmation + FirstRupeeEvidence verified-sale; (6) fact intake via U7 contract (Commerce→Learning); (7) Published & Metrics evidence/delivery panels; (8) Dashboard screen composition (30-day window, activity summary, hosting U2 `CapReachedBanner`/`SetupProgress`/caps DTO, U5 published-post DTO, U7 learning/window DTO); (9) accessibility/axe + tests.
- **U7 `u7-learning-playbook-suggestion-verdict`:** (1) metrics projection/not-yet-measured rollups; (2) Playbook entries/evidence read-only; (3) SuggestionSlot/evidence + Accept/Skip + accepted-change record handed to U4; (4) ExperimentVerdict reusing same slot + deadline logic; (5) learning-summary/30-day-window DTO for U6's Dashboard + Published & Metrics (`MetricsCard`, `SuggestionSlot`, `VerdictPanel`) + Playbook (`PlaybookEntry`) UI; (6) accessibility/axe + tests.
- **U8 `u8-daily-cycle-orchestrator`:** (1) DailyRunRecord + idempotent daily execution shell; (2) preflight integrations/permissions/cap-pause fail-closed checks; (3) calls to U5 insights/U7 suggestion-verdict/U4 drafting allowance; (4) never-publish/no-offer-activation guard + audit.
- **U9 `u9-scheduler-operations`:** (1) scheduler ingress route `/api/daily-cycle/tick` wiring + dedicated credential delegation to Foundation (and U2 PUBLIC_API exemption); (2) 09:00 IST schedule configuration/operational documentation; (3) invoke U8 execution entry; (4) readiness/ops status integration preserving existing Operations behaviour.

## Cross-cutting rows

| Concern | Implementing Units | Notes |
|---|---|---|
| Owner approval fence (nothing public without per-item approval) | U3; U4; U6; U7 | Offer publish/unpublish approval U3/U6; content approval U4; suggestion/verdict decisions U7 |
| Model spend caps + fail-closed gate | U2 (Ledger/caps read model, caps view) + U8 (preflight check) | ₹10/day IST + ₹500 lifetime, integer paise, unreadable state treated as paused |
| Security boundaries | U2 (owner session+same-origin, webhook signature boundary, scheduler credential delegation, middleware PUBLIC_API fix) + U6/U5 (provider signature verification) + U9 (scheduler ingress) | No unauthenticated requests; secrets never logged |
| Accessibility (WCAG 2.1 AA, 44×44, axe incl. `/go` and `/buy/[token]`) | U2; U3; U4; U6; U7 | Each UI-owning unit implements/tests its screens; Playwright + axe covers all screens and both buyer pages |
| Test-after posture / 80% coverage / no live calls | All units | Stubbed external seams; existing tests green; CI gate |

## Coverage verification

- Upstream stories: 31 (`US1.1`–`US9.1`), all 31 assigned to at least one unit; no story left unassigned.
- Every unit U1–U9 appears in at least one story row (U1: US1.4; U2–U7: multiple; U8/U9: US9.1).
- Every refined-mockup screen, control and command is named in `unit-of-work.md` responsibilities and mapped above.
- All unit IDs/directories match the dependency DAG edge block.
- Traceability file (`traceability.json`) records every story ID with status `OK` and a target unit ID that appears on that story's row above.
