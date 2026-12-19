# Functional Design — Business Rules (u1-loop-skeleton)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U1 `u1-loop-skeleton`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U1 → US1.4)
- [stories] `inception/user-stories/stories.md` (US1.4 AC1.4.1–AC1.4.4)
- [components] `inception/domain-design/components.md`
- [contracts] `inception/contract-design/contract-summary.md`

## Business rules

```yaml
rules:
  - id: BR1.1
    statement: The owner setup checklist and gate must show the ordered four steps (Instagram professional account, Meta app with Instagram Login + content publishing permission, model-provider API key, Razorpay merchant account/keys), each with done/pending status and where it connects, before any content is generated or published.
    category: policy
    applies_to: [SetupState, Console, ContentStudio]
    trigger: First-run owner opens Queue, Dashboard or Settings, or any live publish/payment is attempted.
    logic: IF setup is not complete (steps 1-4 all done) THEN show the ordered checklist with done/pending status and where each connects AND block content generation/publish/payment.
    violation: No proposals appear; live publish and checkout/payment are refused with the missing prerequisite shown; UI displays the ordered checklist.
    source: FR1.4 / AC1.4.1 / AC1.4.2 / AC1.4.3
  - id: BR1.2
    statement: Live publish and checkout/payment are blocked until setup, permissions/caps save and offer acceptance are all complete; the missing prerequisite is shown in plain language.
    category: authorization
    applies_to: [InstagramChannel, Commerce, Console]
    trigger: A live publish or checkout/payment is attempted while prerequisites are incomplete.
    logic: IF setupComplete != true OR permissionsCapsSaved != true OR offerAccepted != true THEN refuse the live action AND return the missing prerequisite; ELSE allow the action to proceed.
    violation: Action refused; item stays unpublished; no payment/checkout created; plain-language prerequisite shown.
    source: FR1.4 / AC1.4.2 / AC1.4.3
  - id: BR1.3
    statement: Permission modes govern internal, non-public actions only; every public action (post, offer, checkout, sell) requires individual owner approval regardless of permission mode, and no automated DMs, public posting or selling occurs.
    category: authorization
    applies_to: [Foundation, ContentStudio, InstagramChannel, Commerce, Learning, DailyCycleOrchestrator]
    trigger: Any internal or public action is requested.
    logic: IF action is internal (research, insights, drafting, self-evaluation, analysis, playbook update) THEN apply the selected permission mode (No Permission blocks; Ask Every Time requests approval; Allow Once single execution; Allow Automatically bounded); IF action is public/consequential THEN require individual owner approval regardless of mode.
    violation: Internal action blocked or queued for approval; public action never auto-approved; no automated DM/public posting/selling.
    source: FR4.3 / US4.2
  - id: BR1.4
    statement: Cap and pause state is fail-closed: unreadable or unavailable cap/pause state is treated as paused, so no model spend or external action occurs; caps use integer paise and the IST calendar date for the daily reset.
    category: constraint
    applies_to: [Runtime, DailyCycleOrchestrator, InstagramChannel, ContentStudio, Learning]
    trigger: Any model spend, publish or daily-cycle action is attempted, or cap/pause state is read.
    logic: IF capState is unreadable/unavailable OR paused=true OR reserve would exceed ₹10/day (IST date) or ₹500 lifetime THEN refuse the action AND treat state as paused; ELSE reserve against caps in integer paise before the provider call.
    violation: Action refused; no model spend or external action; no fabricated metrics; state shown as "unknown" not ₹0.
    source: FR8.1 / FR8.2 / NFR2 / AC5.4.4-AC5.4.6 / AC8.1.5 / AC8.2.1
```

## Rules summary

| ID | Category | Applies to | Source |
|---|---|---|---|
| BR1.1 | policy | SetupState, Console, ContentStudio | FR1.4 / AC1.4.1–AC1.4.3 |
| BR1.2 | authorization | InstagramChannel, Commerce, Console | FR1.4 / AC1.4.2–AC1.4.3 |
| BR1.3 | authorization | Foundation, ContentStudio, InstagramChannel, Commerce, Learning, DailyCycleOrchestrator | FR4.3 / US4.2 |
| BR1.4 | constraint | Runtime, DailyCycleOrchestrator, InstagramChannel, ContentStudio, Learning | FR8.1 / FR8.2 / NFR2 / AC5.4.4–AC5.4.6 / AC8.1.5 / AC8.2.1 |

No new rules are introduced beyond the approved requirements; these rules restate and scope the setup, permission, cap and fail-closed boundaries that U1's integration skeleton exercises with stubbed external seams.