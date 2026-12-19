# Functional Design — Questions (u2-foundation-security-console)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U2 `u2-foundation-security-console`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U2 → US1.1, US1.2, US1.3, US1.4, US1.5, US4.2, US4.3, US4.5, US5.1, US5.4, US8.1, US8.2)
- [stories] `inception/user-stories/stories.md` (US1.1–US1.5, US4.2–US4.5, US5.1, US5.4, US8.1, US8.2)
- [requirements] `inception/requirements-analysis/requirements.md` (FR1.1–FR1.5, FR4.1–FR4.4, FR5.1, FR5.3, FR8.1–FR8.2, NFR1–NFR7)
- [components] `inception/domain-design/components.md` (Foundation, Runtime, Console)
- [contracts] `inception/contract-design/contract-summary.md` (C01, C02, C04, C07, C12, C16, C20, X00, X04a)

## Q1. [Architect] What is the permission-mode state machine for U2?

- A. Four modes (No Permission, Ask Every Time, Allow Once, Allow Automatically) with a PermissionRequest lifecycle (pending → approved/denied/expired), PermissionGrant records (scope, decision, timestamp, expiry), and an enforcement check contract. Ask Every Time creates a Queue card and pauses until decided; Allow Once consumes once or expires in 24h; Allow Automatically bounded to 30-day window; No Permission blocks.
- B. Simplify to two modes (block/all) for V1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Four modes with PermissionRequest lifecycle, PermissionGrant records, enforcement check contract. Ask Every Time creates Queue card and pauses; Allow Once consumes once or expires 24h; Allow Automatically bounded 30-day window; No Permission blocks. (2026-12-18)

## Q2. [Architect] How should the fail-closed cap/pause state be designed?

- A. Unreadable/unavailable cap or pause state is treated as paused (fail closed): no model spend or external action. Caps use integer paise with IST daily reset (₹10/day) and ₹500 lifetime. PauseState and SpendReservation entities owned by Runtime. CapReachedBanner is a U2 component hosted exclusively by U6 Dashboard.
- B. Allow spend on ambiguity with a warning.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Unreadable/unavailable cap or pause state treated as paused (fail closed). Caps use integer paise with IST daily reset (Rs 10/day) and Rs 500 lifetime. PauseState and SpendReservation entities owned by Runtime. CapReachedBanner is U2 component hosted exclusively by U6 Dashboard. (2026-12-18)

## Q3. [Architect] How should the middleware PUBLIC_API exemption be designed for U2?

- A. Exempt `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`, and `/api/daily-cycle/tick` from same-origin/owner-session checks so machine calls without Origin reach handlers; owner console writes (`/api/console/*`) remain protected by owner session + same-origin. Scheduler credential validation delegated to Foundation for `/api/daily-cycle/tick`.
- B. Exempt all `/api/*` routes.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Exempt /api/webhooks/*, /api/instagram/tick, /api/commerce/tick, /api/learning/tick, /api/daily-cycle/tick from same-origin/owner-session checks. Owner console writes (/api/console/*) remain protected. Scheduler credential validation delegated to Foundation for /api/daily-cycle/tick. (2026-12-18)

## Q4. [Architect] How should the immediate Instagram token deletion be designed?

- A. On owner disconnect or token revocation, Foundation deletes the stored Instagram access token from SecretRecord immediately and permanently, triggered by InstagramChannel (U5). Completion is confirmed to the owner; audit records the event without logging the token. Idempotent (deleting an already-deleted token succeeds).
- B. Soft-delete with a retention window.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. On owner disconnect or token revocation, Foundation deletes stored Instagram access token from SecretRecord immediately and permanently, triggered by InstagramChannel (U5). Completion confirmed to owner; audit records event without logging token. Idempotent. (2026-12-18)

## Q5. [Architect] How should the setup checklist and gate be designed?

- A. Ordered four steps (Instagram professional account → Meta app with Instagram Login + content publishing → model API key → Razorpay merchant account/keys), each with done/pending status and where it connects. Setup gate blocks content generation/publish/payment until all four steps complete, permissions/caps saved, and offer accepted. `SetupChecklistCard` and `SetupProgress` are U2 components rendered by U4 Queue, U6 Dashboard, and U2 Settings.
- B. Simplify to a single "setup complete" boolean.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Ordered four steps (Instagram professional account -> Meta app -> model API key -> Razorpay), each with done/pending status and where it connects. Setup gate blocks content generation/publish/payment until all four complete, permissions/caps saved, and offer accepted. SetupChecklistCard and SetupProgress are U2 components rendered by U4 Queue, U6 Dashboard, U2 Settings. (2026-12-18)

## Q6. [Architect] How should the console shell and sign-in be designed?

- A. Single-owner sign-in (`/signin`, email+password, no sign-up/second-account path), landing on `/console/approvals`. Console shell with navigation, accessibility baseline (WCAG 2.1 AA, 44×44 touch targets, keyboard navigation, focus indicators, contrast 4.5:1 text / 3:1 controls). Settings screen (`/console/settings`) with PermissionModeForm, connection status incl. insights permission, caps progress, and ordered setup steps when connections incomplete.
- B. Multi-user auth with roles.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Single-owner sign-in (/signin, email+password, no sign-up/second-account path), landing on /console/approvals. Console shell with navigation, accessibility baseline (WCAG 2.1 AA, 44x44 touch targets, keyboard navigation, focus indicators, contrast 4.5:1 text / 3:1 controls). Settings screen (/console/settings) with PermissionModeForm, connection status incl. insights permission, caps progress, ordered setup steps when connections incomplete. (2026-12-18)

## Q7. [Architect] How should the caps view be designed?

- A. Caps view shows ₹10/day IST reset, ₹500 lifetime cap, integer paise, daily remaining, lifetime remaining, spend-unknown indicator ("unknown" not ₹0), and paused state. CapReachedBanner is a U2 component (sole host capability, consumed/rendered exclusively by U6 Dashboard). No cap banner on Settings.
- B. Show only a single "cap reached" boolean.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Caps view shows Rs 10/day IST reset, Rs 500 lifetime cap, integer paise, daily remaining, lifetime remaining, spend-unknown indicator ("unknown" not Rs 0), and paused state. CapReachedBanner is U2 component (sole host, consumed exclusively by U6 Dashboard). No cap banner on Settings. (2026-12-18)

## Consolidated Summary Confirmation

- Q1 A — Four permission modes with PermissionRequest lifecycle, PermissionGrant records, enforcement check contract.
- Q2 A — Fail-closed cap/pause state; integer paise with IST daily reset and lifetime cap; CapReachedBanner U2 component.
- Q3 A — PUBLIC_API exemption for machine routes; owner console writes protected.
- Q4 A — Immediate permanent token deletion; idempotent; audit without token.
- Q5 A — Ordered four-step setup checklist with done/pending; setup gate blocks until complete.
- Q6 A — Single-owner sign-in; console shell with accessibility baseline; Settings screen.
- Q7 A — Caps view with daily/lifetime remaining, spend-unknown, paused state; CapReachedBanner sole host.

- Looks correct
- Request changes

[Answer]: Looks correct