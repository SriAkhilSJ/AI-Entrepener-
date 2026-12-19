# Functional Design — Functional Specification (u2-foundation-security-console)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U2 `u2-foundation-security-console`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U2 → US1.1, US1.2, US1.3, US1.4, US1.5, US4.2, US4.3, US4.5, US5.1, US5.4, US8.1, US8.2)
- [stories] `inception/user-stories/stories.md` (US1.1–US1.5, US4.2–US4.5, US5.1, US5.4, US8.1, US8.2)
- [requirements] `inception/requirements-analysis/requirements.md` (FR1.1–FR1.5, FR4.1–FR4.4, FR5.1, FR5.3, FR8.1–FR8.2, NFR1–NFR7)
- [components] `inception/domain-design/components.md` (Foundation, Runtime, Console)
- [contracts] `inception/contract-design/contract-summary.md` (C01, C02, C04, C07, C12, C16, C20, X00, X04a)
- [questions] `construction/u2-foundation-security-console/functional-design/functional-design-questions.md` (Q1–Q7 all answered A, summary confirmed)

## Scope

U2 owns the Foundation security/permission core, the Console shell/sign-in/Settings screens, and the shared setup-gate/caps UI components. It does not own Dashboard screen composition (U6), Queue screen (U4), or the offer/publish flows (U3/U5). U2 provides the security boundaries, permission-mode subsystem, fail-closed cap/pause state, setup checklist/gate, and accessibility baseline that other units consume.

## Minimal happy path (one pass through the loop)

1. Owner signs in to the single owner account (`/signin`, email+password) and lands on Queue (`/console/approvals`); no sign-up/second-account path exists (AC1.1.1, AC1.1.6).
2. First-run owner sees the ordered four-step setup checklist on Queue, Dashboard, or Settings (AC1.4.1).
3. Owner connects Instagram professional account (AC1.2.1), model API key and Razorpay (AC1.3.1); secrets stored encrypted, never shown back (AC1.3.2, AC1.3.3).
4. Owner saves permission mode (one of four) and caps in Settings; permission scope, decision, timestamp, expiry recorded (AC4.2.1, AC4.2.3).
5. Setup gate blocks content generation/publish/payment until all four steps complete + permissions/caps saved + offer accepted (AC1.4.2, AC1.4.3).
6. Permission modes govern internal actions only; public actions always require individual owner approval (AC4.2.2, AC4.2.9, AC4.2.10).
7. Cap/pause state is fail-closed: unreadable state treated as paused; no model spend or external action on ambiguity (AC5.4.4–AC5.4.6).
8. Owner-originated console writes require owner session + same-origin; provider webhooks require verified signature; scheduler ticks require dedicated credential (AC1.5.7–AC1.5.9).
9. Middleware exempts machine routes (webhooks, ticks) from same-origin check so provider/scheduler POSTs reach handlers (AC5.1.8).
10. On Instagram disconnect/revocation, Foundation deletes the stored token immediately and permanently; audit records without token (AC1.5.3).
11. Console screens meet WCAG 2.1 AA baseline (keyboard, focus, contrast, labels, 44×44 touch targets) (AC4.5.1–AC4.5.10).
12. V1 data inventory enforced: only listed fields stored; no card/bank details; retention/erasure rules applied (AC1.5.1–AC1.5.6, AC1.5.10–AC1.5.11).

## Failure/edge stubs covered (minimal)

- Invalid credentials → plain-language error, entered value kept (AC1.1.3).
- Personal Instagram account → rejected with plain-language explanation (AC1.2.3).
- Missing insights permission → setup fails clearly, no metrics fabricated (AC1.2.4).
- Missing/invalid key → plain-language error naming field and expected form (AC1.3.4).
- Secret never appears in logs or responses (AC1.3.2, AC1.3.3).
- No sign-up/second-account path exists (AC1.1.6).
- Permission mode No Permission → internal action blocked (AC4.2.4).
- Ask Every Time → Queue card, action paused until approved/denied/expired (AC4.2.5, AC4.3.1–AC4.3.5).
- Allow Once → consumed once or expires 24h (AC4.2.6, AC4.2.7).
- Allow Automatically → bounded to 30-day window, revocable (AC4.2.8).
- Cap/pause unreadable → treated as paused, no spend (AC5.4.4–AC5.4.6).
- Unauthenticated console write → 401/403 (AC1.5.7).
- Invalid webhook signature → rejected (AC1.5.8).
- Missing scheduler credential → 401 (AC1.5.9).
- Token deletion on disconnect → immediate, permanent, idempotent (AC1.5.3).

## State transitions (minimal)

- PermissionModeSetting: created on first selection → updated on change; mode applies to internal actions only.
- PermissionRequest: `pending` → `approved` (owner approves) | `denied` (owner denies) | `expired` (24h unanswered).
- PermissionGrant: created on approval → `consumed` (Allow Once used) | `expired` (time passed).
- OwnerSession: `active` → `revoked` (logout/timeout) | `expired` (30-day sliding).
- SetupState: steps `pending` → `done` individually; `setupComplete` = all four done; gate = setupComplete && permissionsCapsSaved && offerAccepted.
- PauseState: `active` → `paused` (cap reached or manual) | `unreadable` (treated as paused).

## Derived views

### Entity-relationship diagram

```mermaid
erDiagram
    Project ||--o{ PermissionModeSetting : "has"
    Project ||--o{ PermissionRequest : "has"
    Project ||--o{ PermissionGrant : "has"
    Project ||--o{ OwnerSession : "has"
    Project ||--|| SetupState : "has"
    Project ||--|| PauseState : "has"
    Project ||--o{ SpendReservation : "has"
    PermissionRequest ||--o| PermissionGrant : "produces"
```

### Rules summary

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

### Traceability

Upstream IDs for this Unit (from `unit-of-work-story-map.md` row U2 → US1.1, US1.2, US1.3, US1.4, US1.5, US4.2, US4.3, US4.5, US5.1, US5.4, US8.1, US8.2): `AC1.1.1`–`AC1.1.6`, `AC1.2.1`–`AC1.2.4`, `AC1.3.1`–`AC1.3.4`, `AC1.4.1`–`AC1.4.4`, `AC1.5.1`–`AC1.5.14`, `AC4.2.1`–`AC4.2.10`, `AC4.3.1`–`AC4.3.5`, `AC4.5.1`–`AC4.5.10`, `AC5.1.8`, `AC5.4.4`–`AC5.4.6`, `AC8.1.5`, `AC8.2.1`. Each maps to one or more BR IDs in `rules.md` (see `traceability.json`). No frontend-components.md is produced for this Unit (UI components are owned by U2 but their design is captured in entities.md component list and the existing refined mockups). No new business rules beyond the approved requirements are introduced.