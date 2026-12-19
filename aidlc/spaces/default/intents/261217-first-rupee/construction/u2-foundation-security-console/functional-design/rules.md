# Functional Design — Business Rules (u2-foundation-security-console)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U2 `u2-foundation-security-console`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U2 → US1.1, US1.2, US1.3, US1.4, US1.5, US4.2, US4.3, US4.5, US5.1, US5.4, US8.1, US8.2)
- [stories] `inception/user-stories/stories.md` (US1.1–US1.5, US4.2–US4.5, US5.1, US5.4, US8.1, US8.2)
- [components] `inception/domain-design/components.md`
- [contracts] `inception/contract-design/contract-summary.md`

## Business rules

```yaml
rules:
  - id: BR2.1
    statement: Permission modes govern internal, non-public actions only; every public action (post, offer, checkout, sell) requires individual owner approval regardless of permission mode, and no automated DMs, public posting or selling occurs.
    category: authorization
    applies_to: [Foundation, ContentStudio, InstagramChannel, Commerce, Learning, DailyCycleOrchestrator]
    trigger: Any internal or public action is requested.
    logic: IF action is internal (research, insights, drafting, self-evaluation, analysis, playbook update) THEN apply the selected permission mode (No Permission blocks; Ask Every Time requests approval; Allow Once single execution; Allow Automatically bounded); IF action is public/consequential THEN require individual owner approval regardless of mode.
    violation: Internal action blocked or queued for approval; public action never auto-approved; no automated DM/public posting/selling.
    source: FR4.3 / US4.2 / US4.2.9 / US4.2.10

  - id: BR2.2
    statement: Ask Every Time permission requests expire after 24 hours if unanswered, and the expiry is recorded.
    category: constraint
    applies_to: [Foundation, Console]
    trigger: A permission request is created and 24 hours pass without a decision.
    logic: IF request.status == pending AND now > request.expiresAt THEN set status = expired AND record expiry in audit.
    violation: Request expires without running; expiry recorded in audit.
    source: FR4.3 / US4.2.7 / US4.3.5

  - id: BR2.3
    statement: Allow Once grants are consumed once or expire in 24 hours, whichever comes first.
    category: constraint
    applies_to: [Foundation]
    trigger: An Allow Once grant is used or 24 hours pass.
    logic: IF grant.consumedAt IS NULL AND now > grant.expiresAt THEN mark expired; IF grant is used THEN set consumedAt = now.
    violation: Grant cannot be reused after consumption or expiry.
    source: FR4.3 / US4.2.6 / US4.2.7

  - id: BR2.4
    statement: Allow Automatically grants are bounded to the 30-day experiment window and can be revoked at any time.
    category: constraint
    applies_to: [Foundation]
    trigger: An Allow Automatically grant is used or the 30-day window ends or the owner revokes.
    logic: IF now > windowEnd OR revokedAt IS NOT NULL THEN block action; ELSE allow bounded internal action.
    violation: Action blocked after window end or revocation.
    source: FR4.3 / US4.2.8

  - id: BR2.5
    statement: Cap and pause state is fail-closed: unreadable or unavailable cap/pause state is treated as paused, so no model spend or external action occurs.
    category: constraint
    applies_to: [Runtime, DailyCycleOrchestrator, InstagramChannel, ContentStudio, Learning]
    trigger: Any model spend, publish or daily-cycle action is attempted, or cap/pause state is read.
    logic: IF capState is unreadable/unavailable OR paused = true OR reserve would exceed Rs 10/day (IST date) or Rs 500 lifetime THEN refuse the action AND treat state as paused; ELSE reserve against caps in integer paise before the provider call.
    violation: Action refused; no model spend or external action; no fabricated metrics; state shown as "unknown" not Rs 0.
    source: FR8.1 / FR8.2 / NFR2 / AC5.4.4 / AC5.4.5 / AC5.4.6 / AC8.1.5 / AC8.2.1

  - id: BR2.6
    statement: Caps use integer paise with IST daily reset (Rs 10/day) and Rs 500 lifetime cap.
    category: constraint
    applies_to: [Runtime]
    trigger: Any cap check or reservation.
    logic: Convert all amounts to integer paise; daily reset at IST midnight (Asia/Kolkata); lifetime cap is cumulative across all days.
    violation: Floating-point amounts rejected; cap exceeded → action blocked.
    source: FR8.1 / FR8.2 / NFR2

  - id: BR2.7
    statement: Setup gate blocks content generation, publish, and payment until setup is complete, permissions/caps are saved, and offer is accepted.
    category: authorization
    applies_to: [Console, ContentStudio, InstagramChannel, Commerce]
    trigger: Content generation, publish, or payment is attempted.
    logic: IF setupComplete != true OR permissionsCapsSaved != true OR offerAccepted != true THEN refuse the action AND return the missing prerequisite; ELSE allow.
    violation: Action refused; item stays unpublished; no payment/checkout created; plain-language prerequisite shown.
    source: FR1.4 / AC1.4.2 / AC1.4.3

  - id: BR2.8
    statement: Single-owner account: no sign-up or second-owner-account creation path exists.
    category: authorization
    applies_to: [Foundation, Console]
    trigger: Any authentication or account creation request.
    logic: IF request is sign-up or second-account creation THEN reject; only the pre-existing single owner account can sign in.
    violation: Request rejected with 403 or 404; no account created.
    source: FR1.1 / AC1.1.6

  - id: BR2.9
    statement: Owner-originated console writes require owner session + same-origin; provider webhooks require verified provider signature; scheduler ticks require dedicated scheduler credential.
    category: authorization
    applies_to: [Foundation, Console]
    trigger: Any console write, webhook, or scheduler tick request.
    logic: IF console write AND (no valid owner session OR origin mismatch) THEN reject 401/403; IF webhook AND (no valid provider signature) THEN reject 400; IF scheduler tick AND (no valid scheduler credential) THEN reject 401.
    violation: Request rejected; no data modified.
    source: FR1.5 / AC1.5.7 / AC1.5.8 / AC1.5.9

  - id: BR2.10
    statement: Middleware PUBLIC_API exemption allows machine calls without Origin header for webhook and tick routes, while owner console writes remain protected.
    category: authorization
    applies_to: [Foundation, Console]
    trigger: Any HTTP request to /api/* routes.
    logic: IF path matches PUBLIC_API (/api/health, /api/ready, /api/tick, /api/auth, /api/webhook, /api/checkout, /api/webhooks/*, /api/instagram/tick, /api/commerce/tick, /api/learning/tick, /api/daily-cycle/tick) THEN skip same-origin check; ELSE IF path matches /api/console/* THEN require owner session + same-origin.
    violation: Non-exempt routes without valid session/origin are rejected 401/403.
    source: FR5.1 / AC5.1.8 / FR1.5

  - id: BR2.11
    statement: Immediate permanent deletion of stored Instagram access token on owner disconnect or revocation, triggered by InstagramChannel, with completion confirmed to owner and audit without token.
    category: constraint
    applies_to: [Foundation, InstagramChannel]
    trigger: Owner disconnects Instagram account or token is revoked.
    logic: IF disconnect OR revocation THEN delete SecretRecord token immediately AND permanently AND confirm deletion to owner AND audit event without token value. Idempotent: deleting already-deleted token succeeds.
    violation: Token remains stored; audit missing.
    source: FR1.2 / AC1.5.3 / NFR1

  - id: BR2.12
    statement: V1 data inventory: only listed fields stored for owner and buyer records; no card/bank details or unnecessary buyer contact info.
    category: constraint
    applies_to: [Foundation, Commerce]
    trigger: Any data storage or inspection.
    logic: IF field not in V1 inventory THEN reject storage; card/bank details and unnecessary buyer contact info never stored.
    violation: Storage refused or field stripped.
    source: NFR1 / AC1.5.1 / AC1.5.2

  - id: BR2.13
    statement: Retention: operational buyer delivery data deleted/anonymised 90 days after completion; accounting records kept for verified statutory period; manual access/erasure process documented and tested before go-live.
    category: policy
    applies_to: [Commerce, Foundation]
    trigger: Transaction completion, retention check, access/erasure request.
    logic: IF 90 days after completion THEN delete/anonymise operational buyer delivery data; IF legally required THEN keep accounting records for statutory period; IF access/erasure request THEN follow documented manual process with identity verification.
    violation: Data retained beyond policy or erased without verification.
    source: NFR1 / AC1.5.4 / AC1.5.5 / AC1.5.6 / AC1.5.10 / AC1.5.11

  - id: BR2.14
    statement: Audit entries record actor, action, affected resource, timestamp and outcome without logging secrets or tokens.
    category: constraint
    applies_to: [Foundation]
    trigger: Any auditable action (proposal edit, Instagram connection change, owner-requested draft).
    logic: IF auditable action THEN write AuditEntry with actor, action, resource, timestamp, outcome; NEVER include secret/token values in any field.
    violation: Audit entry missing or contains secret/token.
    source: FR1.5 / AC1.5.12 / AC1.5.13 / AC1.5.14 / NFR1

  - id: BR2.15
    statement: Accessibility baseline: WCAG 2.1 AA, keyboard navigation, visible focus indicators, logical tab order, contrast 4.5:1 text / 3:1 controls, visible labels, status not by colour alone, plain-language errors, 44×44 px touch targets on mobile.
    category: constraint
    applies_to: [Console]
    trigger: Any console screen render.
    logic: IF console screen THEN all accessibility checks must pass (keyboard reachable, focus visible, tab order logical, contrast sufficient, labels present, status not colour-only, errors plain-language, touch targets ≥44×44 px on mobile).
    violation: Accessibility check fails; screen not compliant.
    source: NFR6 / US4.5 / AC4.5.1–AC4.5.10
```

## Rules summary

| ID | Category | Applies to | Source |
|---|---|---|---|
| BR2.1 | authorization | Foundation, ContentStudio, InstagramChannel, Commerce, Learning, DailyCycleOrchestrator | FR4.3 / US4.2 |
| BR2.2 | constraint | Foundation, Console | FR4.3 / US4.2.7 / US4.3.5 |
| BR2.3 | constraint | Foundation | FR4.3 / US4.2.6 / US4.2.7 |
| BR2.4 | constraint | Foundation | FR4.3 / US4.2.8 |
| BR2.5 | constraint | Runtime, DailyCycleOrchestrator, InstagramChannel, ContentStudio, Learning | FR8.1 / FR8.2 / NFR2 |
| BR2.6 | constraint | Runtime | FR8.1 / FR8.2 / NFR2 |
| BR2.7 | authorization | Console, ContentStudio, InstagramChannel, Commerce | FR1.4 / AC1.4.2 / AC1.4.3 |
| BR2.8 | authorization | Foundation, Console | FR1.1 / AC1.1.6 |
| BR2.9 | authorization | Foundation, Console | FR1.5 / AC1.5.7–AC1.5.9 |
| BR2.10 | authorization | Foundation, Console | FR5.1 / AC5.1.8 / FR1.5 |
| BR2.11 | constraint | Foundation, InstagramChannel | FR1.2 / AC1.5.3 / NFR1 |
| BR2.12 | constraint | Foundation, Commerce | NFR1 / AC1.5.1 / AC1.5.2 |
| BR2.13 | policy | Commerce, Foundation | NFR1 / AC1.5.4–AC1.5.6 / AC1.5.10–AC1.5.11 |
| BR2.14 | constraint | Foundation | FR1.5 / AC1.5.12–AC1.5.14 / NFR1 |
| BR2.15 | constraint | Console | NFR6 / US4.5 / AC4.5.1–AC4.5.10 |
