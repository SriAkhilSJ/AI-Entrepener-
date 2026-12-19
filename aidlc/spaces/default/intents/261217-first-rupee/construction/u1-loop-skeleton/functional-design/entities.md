# Functional Design — Entities (u1-loop-skeleton)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U1 `u1-loop-skeleton`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U1 → US1.4)
- [stories] `inception/user-stories/stories.md` (US1.4 AC1.4.1–AC1.4.4)
- [components] `inception/domain-design/components.md` (Foundation, Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning, Console, Operations, DailyCycleOrchestrator)
- [contracts] `inception/contract-design/contract-summary.md` (C01–C21, X00–X06)

## Entity model

U1 introduces **no new persistent entities** and no new schema. It exercises the existing entities/contracts owned by U2–U9 through integration wiring and contract-shaped in-memory fixtures, with stubbed external integrations. No new data types, validation constraints, allowed values or relationship cardinality are specified here; full schemas belong to the Functional Design stages of the owning units (U2–U9).

```yaml
entities: []
```

### Owned entity references (read-only, not owned by U1)

| Entity | Owning component/unit | Used by U1 for |
|---|---|---|
| Project | Foundation / U2 | Setup gate context and scope |
| OwnerSession | Foundation / U2 | Owner sign-in/landing and gate checks |
| AuditEntry | Foundation / U2 | Audit without secrets during integration flow |
| SetupState (read model) | Foundation / U2 | Queue hiding and live-action gating |
| PermissionModeSetting / PermissionRequest / PermissionGrant | Foundation / U2 | Permission-mode enforcement checks |
| Offer | Commerce / U3 | Offer acceptance and publish gate state |
| ProductFileVersion | Commerce / U3 | Approved file version precondition |
| ContentProposal / ReferralCode / ApprovalAuthorization | ContentStudio / U4 | Draft, self-evaluation and approval seam |
| Publication / InsightSnapshot | InstagramChannel / U5 | Publish with referral code and metrics seam |
| PaymentRecord / DeliveryGrant / FirstRupeeEvidence / OwnerConfirmation | Commerce / U6 | Paid transaction and evidence seam |
| PlaybookEntry / SuggestionSlot / ExperimentVerdict | Learning / U7 | Metrics and suggestion/verdict seam |
| DailyRunRecord | DailyCycleOrchestrator / U8 | Daily run idempotency seam |
| PauseState / SpendReservation | Runtime / U2 | Fail-closed cap/pause gate seam |

### U1-internal test fixtures (not persisted, not imported by later units)

- `SkeletonIntegrationScenario` — in-memory scenario descriptor (scenarioId, description, stubbedSeams, expectedHappyPath, expectedFailureStub) used only by U1's own integration/contract tests.
- `SkeletonRunRecord` — in-memory verification record (runId, scenarioId, result, startedAt, completedAt, green) used only by U1's own tests; not a domain entity and not persisted.

No later unit imports these fixtures; U1's fixtures and contract tests are internal to its own slice.