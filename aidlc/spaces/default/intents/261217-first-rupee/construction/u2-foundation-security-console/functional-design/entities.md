# Functional Design — Entities (u2-foundation-security-console)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U2 `u2-foundation-security-console`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U2 → US1.1, US1.2, US1.3, US1.4, US1.5, US4.2, US4.3, US4.5, US5.1, US5.4, US8.1, US8.2)
- [stories] `inception/user-stories/stories.md` (US1.1–US1.5, US4.2–US4.5, US5.1, US5.4, US8.1, US8.2)
- [components] `inception/domain-design/components.md` (Foundation, Runtime, Console)
- [contracts] `inception/contract-design/contract-summary.md` (C01, C02, C04, C07, C12, C16, C20, X00, X04a)
- [questions] `construction/u2-foundation-security-console/functional-design/functional-design-questions.md` (Q1–Q7 all answered A, summary confirmed)

## Entity model

```yaml
entities:
  - name: PermissionModeSetting
    description: Owner's selected permission mode for internal actions (one per project).
    attributes:
      - name: settingId
        type: uuid
        required: true
        unique: true
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: mode
        type: enum
        required: true
        allowed: [none, ask, once, auto]
      - name: grantedBy
        type: string
        required: true
      - name: grantedAt
        type: timestamp
        required: true
      - name: expiresAt
        type: timestamp
        required: false
      - name: scope
        type: string
        required: true
      - name: revokedAt
        type: timestamp
        required: false
    constraints:
      - one setting per project
      - mode applies to internal actions only; public actions always require individual approval
    relationships:
      - target: Project
        cardinality: "1:1"
        direction: belongs-to

  - name: PermissionRequest
    description: An Ask Every Time permission request awaiting owner decision.
    attributes:
      - name: requestId
        type: uuid
        required: true
        unique: true
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: action
        type: string
        required: true
      - name: scope
        type: string
        required: true
      - name: status
        type: enum
        required: true
        allowed: [pending, approved, denied, expired]
      - name: requestedAt
        type: timestamp
        required: true
      - name: decidedAt
        type: timestamp
        required: false
      - name: decidedBy
        type: string
        required: false
      - name: expiresAt
        type: timestamp
        required: true
      - name: outcome
        type: string
        required: false
    constraints:
      - expires 24 hours after request if unanswered
      - status transitions: pending → approved | denied | expired
    relationships:
      - target: Project
        cardinality: "N:1"
        direction: belongs-to

  - name: PermissionGrant
    description: A recorded permission decision (scope, decision, timestamp, expiry).
    attributes:
      - name: grantId
        type: uuid
        required: true
        unique: true
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: requestId
        type: uuid
        required: false
        references: PermissionRequest.requestId
      - name: action
        type: string
        required: true
      - name: scope
        type: string
        required: true
      - name: decision
        type: enum
        required: true
        allowed: [approved, denied]
      - name: grantedAt
        type: timestamp
        required: true
      - name: expiresAt
        type: timestamp
        required: false
      - name: consumedAt
        type: timestamp
        required: false
    constraints:
      - Allow Once grants are consumed once or expire in 24h
      - Allow Automatically grants bounded to 30-day window
    relationships:
      - target: Project
        cardinality: "N:1"
        direction: belongs-to
      - target: PermissionRequest
        cardinality: "0..1:1"
        direction: references

  - name: OwnerSession
    description: Authenticated owner session (single owner account).
    attributes:
      - name: sessionId
        type: string
        required: true
        unique: true
      - name: ownerId
        type: uuid
        required: true
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: issuedAt
        type: timestamp
        required: true
      - name: expiresAt
        type: timestamp
        required: true
      - name: revokedAt
        type: timestamp
        required: false
    constraints:
      - 30-day sliding expiry
      - single owner account; no sign-up/second-account path
    relationships:
      - target: Project
        cardinality: "N:1"
        direction: belongs-to

  - name: SetupState
    description: Read model for the four-step setup checklist and gate.
    attributes:
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: step1Instagram
        type: enum
        required: true
        allowed: [done, pending]
      - name: step2MetaApp
        type: enum
        required: true
        allowed: [done, pending]
      - name: step3ModelKey
        type: enum
        required: true
        allowed: [done, pending]
      - name: step4Razorpay
        type: enum
        required: true
        allowed: [done, pending]
      - name: setupComplete
        type: boolean
        required: true
      - name: permissionsCapsSaved
        type: boolean
        required: true
      - name: offerAccepted
        type: boolean
        required: true
      - name: missingPrerequisite
        type: string
        required: false
      - name: setupSteps
        type: array
        required: true
        description: "Ordered four steps with order, label, status (done/pending), where (connection location)"
      - name: instagramConnected
        type: boolean
        required: true
      - name: modelProviderConnected
        type: boolean
        required: true
      - name: razorpayConnected
        type: boolean
        required: true
      - name: insightsPermissionGranted
        type: boolean
        required: true
    constraints:
      - setupComplete = all four steps done
      - gate blocks content generation/publish/payment until setupComplete && permissionsCapsSaved && offerAccepted
    relationships:
      - target: Project
        cardinality: "1:1"
        direction: belongs-to

  - name: PauseState
    description: Fail-closed cap/pause state owned by Runtime.
    attributes:
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: readable
        type: boolean
        required: true
        description: "Whether the cap/pause state could be read; false means unreadable (treated as paused)"
      - name: paused
        type: boolean
        required: true
      - name: pauseReason
        type: string
        required: false
      - name: capState
        type: enum
        required: true
        allowed: [none, daily_reached, lifetime_reached, unreadable]
      - name: dailyRemainingPaise
        type: integer
        required: false
      - name: lifetimeRemainingPaise
        type: integer
        required: false
      - name: spendUnknown
        type: boolean
        required: true
      - name: resetsAtIst
        type: timestamp
        required: true
    constraints:
      - unreadable/unavailable state treated as paused (fail closed)
      - caps in integer paise; daily reset at IST midnight
    relationships:
      - target: Project
        cardinality: "1:1"
        direction: belongs-to

  - name: SpendReservation
    description: A reservation against the daily/lifetime caps before a provider call.
    attributes:
      - name: reservationId
        type: uuid
        required: true
        unique: true
      - name: projectId
        type: uuid
        required: true
        references: Project.projectId
      - name: amountPaise
        type: integer
        required: true
      - name: status
        type: enum
        required: true
        allowed: [reserved, settled, released, exception]
      - name: reservedAt
        type: timestamp
        required: true
      - name: settledAt
        type: timestamp
        required: false
    constraints:
      - integer paise only; no floating point
      - reservation must be settled or released after provider call
    relationships:
      - target: Project
        cardinality: "N:1"
        direction: belongs-to
```

### Owned entity references (read-only, not owned by U2)

| Entity | Owning component/unit | Used by U2 for |
|---|---|---|
| Project | Foundation / U2 | Scope and tenancy |
| AuditEntry | Foundation / U2 | Audit without secrets |
| Secret | Foundation / U2 | Encrypted credential storage |
| InstagramConnection | Foundation / U2 | Connection binding for token deletion |

### U2-internal components (not persisted entities)

- `PermissionModeForm` — Settings screen component for selecting permission mode
- `PermissionRequestCard` — Queue card for Ask Every Time requests
- `SetupChecklistCard` — ordered four-step checklist component
- `SetupProgress` — progress indicator for setup steps
- `CapReachedBanner` — cap-reached alert (sole host: U6 Dashboard)