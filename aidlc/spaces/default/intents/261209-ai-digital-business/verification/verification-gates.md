# Verification Gates

The owner's decision, recorded 2026-12-14. Three gates, not one: the unit suite must not silently drop the browser tests, and the browser tests must not gate a unit that ships no screens.

| Gate | When | Requirement |
|---|---|---|
| **Unit checkpoint** | Bolts 1–7, at every unit | `npm run typecheck && npm run lint && npm run test:coverage && npm run build` — every test, the 80% line floor, a production build |
| **Console checkpoint** | Bolt 8 | The unit checkpoint **plus** Playwright against the real U8 application: the six screens, keyboard order, one WCAG 2.1 AA scan per screen |
| **Release acceptance** | After Bolt 9 | Full `npm run ci` including E2E, `/api/health` and `/api/ready`, and the restore drill |

## Why the split

The e2e suite in the repository drives the **retired five-unit application** — `queue`, `activity`, `settings`, `setup`, `buy`, `sales`, `weekly`. U1 Foundation ships no screen, so a browser suite that cannot boot against the new unit is not evidence about U1; it is evidence about the old app. Gating U1 on it would either block every unit or force someone to "fix" it into passing, which is how a test suite stops meaning anything.

The same reasoning does not excuse the product from E2E. Bolt 8 builds the console, and at that point the browser suite is rewritten against the real screens and becomes part of the checkpoint again. Release acceptance runs everything, including the operational checks and the restore drill.

## What must be true for the console gate

- The Playwright suite targets the U8 routes and components, not the retired ones.
- Each screen has one accessibility scan and a keyboard-order assertion.
- The suite boots from a clean database in the e2e environment without a live provider, Instagram or payment call.
- A red browser run blocks Bolt 9.

## Current state

- Unit gate: **passing** — 989 tests, 92.2% line coverage, clean typecheck and lint, production build succeeds.
- E2E: **not applicable to U1**, and not silently removed. It is re-armed at Bolt 8.
