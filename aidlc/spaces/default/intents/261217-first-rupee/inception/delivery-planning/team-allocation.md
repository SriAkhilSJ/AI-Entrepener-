# Team Allocation — 261217-first-rupee

## Sources

- [practices] `inception/practices-discovery/team-practices.md` (two-person team, one owner account; owner is sole approver; first build thin end-to-end slice then features; test-after)
- [bolt-plan] `inception/delivery-planning/bolt-plan.md`
- [units] `inception/units-generation/unit-of-work.md`, `unit-of-work-dependency.md`
- [questions] `inception/delivery-planning/delivery-planning-questions.md` (Q4 A: serial, no parallel mobs)

## Team model

- **Team:** two people build this project; the product keeps one owner account, and every product decision and approval is the owner's. The owner is the only approver of anything public; the agent prepares and the owner decides.
- **Mob composition:** AI-only for Construction in this workflow: `aidlc-developer-agent` drives each Bolt's design/code/test work; the owner reviews and approves gates (Plan Approval, summary confirmation, verification command, completion checkpoints, failures). There are no parallel mobs in version one (Q4 A: serial execution, one Bolt at a time).
- **Skill gaps / notes:** none new beyond existing repo capabilities (Next.js 15, TypeScript strict, Vitest/Playwright/axe, Drizzle/Postgres, PGlite, existing u1–u9 units). External seams (Instagram, Razorpay, model provider, scheduler) are stubbed in tests per the testing posture; no live external calls in tests.

## Planned Bolt-to-mob assignment

| Bolt | Units | Planned builder (mob) | Checkpoints | Owner approval gate |
|---|---|---|---|---|
| B1 `B1-loop-skeleton` | U1 | aidlc-developer-agent (AI) | One checkpoint after U1's verified completion (integrated slice) | Owner approves skeleton checkpoint and verification command output |
| B2 `B2-foundation-security-console` | U2 | aidlc-developer-agent (AI) | One checkpoint after U2 | Owner approves completion |
| B3 `B3-research-content-offer-approval` | U3, U4 | aidlc-developer-agent (AI) | Checkpoints after U3 and U4 within the Bolt | Owner approves each Unit completion |
| B4 `B4-publish-insights` | U5 | aidlc-developer-agent (AI) | One checkpoint after U5 | Owner approves completion |
| B5 `B5-commerce-evidence-buyer-pages` | U6 | aidlc-developer-agent (AI) | One checkpoint after U6 | Owner approves completion |
| B6 `B6-learning-playbook-suggestion-verdict` | U7 | aidlc-developer-agent (AI) | One checkpoint after U7 | Owner approves completion |
| B7 `B7-daily-run-scheduler` | U8, U9 | aidlc-developer-agent (AI) | Checkpoints after U8 and U9 within the Bolt | Owner approves each Unit completion |

## Communication and escalation

- All public items (posts, offers, checkout activation, selling) require the owner's per-item approval in the Queue, regardless of permission mode.
- Plan Approval, summary confirmation, verification command selection and any failure are human stops; ordinary completion approvals follow the Construction autonomy choice recorded for this intent.
- Escalation: unresolved ambiguity or a failed verification command stops the Bolt and returns to the owner before proceeding.

## Program Board note

When `team count > 1` with parallel mobs this is the Program Board analog; here the plan is serial and AI-only per Q4 A, so there are no parallel mobs and no cross-mob hand-off.