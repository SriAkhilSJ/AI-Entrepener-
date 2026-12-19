# Refined Mockups — Questions

## Sources

- [rough] `ideation/rough-mockups/wireframes.md`, `user-flow.md`, `rough-mockups-questions.md`
- [stories] `inception/user-stories/stories.md`, `personas.md`, `traceability.json`
- [requirements] `inception/requirements-analysis/requirements.md`
- [practices] `inception/practices-discovery/team-practices.md`

## Q1. [Design] Which UI surfaces should the refined mockups cover?

- A. The project-scoped owner console screens mapped in US1.4 (`/console/approvals`, `/console/projects/[projectId]`, `/console/projects/[projectId]/brain`, `/console/projects/[projectId]/studio`, `/console/settings`, `/signin`) plus the buyer-facing `/buy/[token]` and new `/go` referral-code entry page; legacy `/queue`, `/activity`, `/weekly`, `/sales` are not redesigned (kept only where reachable per US1.4 — `/queue` remains reachable per team practices)
- B. The legacy screens (`/queue`, `/settings`, `/connection`, `/buy/[token]`) as the primary target
- C. Both the console and legacy owner screens fully redesigned side by side
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. The project-scoped owner console screens mapped in US1.4 plus the buyer-facing `/buy/[token]` and new `/go` referral-code entry page; legacy `/queue`, `/activity`, `/weekly`, `/sales` are not redesigned (2026-12-18T07:48:40Z)

## Q2. [Design] Which visual system and components should the refined screens use?

- A. Follow the repo's existing styles: console screens use the existing charcoal/crimson console tokens and primitives in `src/app/console/console.css` and `src/components/console/primitives.tsx` (Panel, KpiCard, StatusBadge, Banner, Skeleton, EmptyState, InlineChart, SafeAnchor, Money, Table); legacy buyer/sign-in pages use the existing `src/ui/tokens.css` tokens and primitives (Button, Banner, Empty, Field); no new component library and no external fonts/icons beyond what the repo already loads
- B. Apply the console crimson theme to every screen including buyer pages
- C. Introduce a new component library / brand palette
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Follow the repo's existing styles: console screens use existing charcoal/crimson console tokens and primitives; legacy buyer/sign-in pages use existing `src/ui/tokens.css` tokens and primitives; no new component library (2026-12-18T07:48:40Z)

## Q3. [Design] What interaction patterns should high-risk and edit flows use?

- A. Use explicit confirmation dialogs for destructive/consequential actions (Reject proposal, Publish Offer & Activate Checkout, Unpublish Offer & Disable Checkout, Retry delivery); inline expanding editor for proposal edit (caption, media selection/order, price note); inline card actions for Approve/Reject/Edit; progressive disclosure ("Show more") for long captions and entries; single suggestion slot with Accept/Skip
- B. Route every action through a multi-step wizard
- C. No confirmation dialogs; act immediately on one click
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Explicit confirmation dialogs for destructive/consequential actions (Reject proposal, Publish Offer & Activate Checkout, Unpublish Offer & Disable Checkout, Retry delivery); inline expanding editor for proposal edit; inline card actions for Approve/Reject/Edit; progressive disclosure for long captions/entries; single suggestion slot with Accept/Skip (2026-12-18T07:48:40Z)

## Q4. [Design] How should screen states and feedback be represented?

- A. Every screen specifies default, loading (existing Skeleton), empty (existing EmptyState), error (plain-language + retry), success, and partial/unknown states ("not yet measured" for unavailable metrics, "unknown" for unknown spend, never 0/₹0; cap-reached banner exclusively on Dashboard; status shown by StatusBadge text + icon, never colour alone; aria-live announcements for async outcomes)
- B. Only the happy path per screen; rely on shared error handling
- C. Full state matrix per screen including these rules plus a new toast system
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Every screen specifies default, loading (existing Skeleton), empty (existing EmptyState), error (plain-language + retry), success, and partial/unknown states; "not yet measured" for unavailable metrics; "unknown" for unknown spend, never 0/₹0; cap-reached banner exclusively on Dashboard; status by StatusBadge text + icon, never colour alone; aria-live announcements for async outcomes (2026-12-18T07:48:40Z)

## Q5. [Design] What responsive breakpoints should the refined mockups specify?

- A. Reuse the existing console layout behaviour: mobile-first single column <768px with drawer navigation and stacked Queue cards, tablet 768–1024px condensed two-column where space permits, desktop >1024px persistent sidebar (248px) + content up to 1440px; all interactive controls across console and buyer pages meet 44x44 px minimum touch targets
- B. Desktop only (>1024px): no mobile or tablet layouts
- C. Custom new breakpoint set unrelated to the existing CSS
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse the existing console layout behaviour: mobile-first single column <768px with drawer navigation and stacked Queue cards, tablet 768–1024px condensed two-column where space permits, desktop >1024px persistent sidebar (248px) + content up to 1440px; all interactive controls across console and buyer pages meet 44x44 px minimum touch targets (2026-12-18T07:48:40Z)

## Q6. [Design] What accessibility compliance level and verification should the refined mockups specify?

- A. WCAG 2.1 AA across all owner console screens and both buyer-facing pages (`/go`, `/buy/[token]`): keyboard operability, visible focus, labels + screen-reader support, 4.5:1 text / 3:1 control contrast, 44x44 touch targets, plain-language accessible errors, status not by colour alone, reduced motion respected; verified with the existing Playwright + axe scans including both buyer pages; no third-party formal audit in version one
- B. WCAG 2.1 AAA across all screens plus an external audit
- C. Baseline only on console screens; buyer pages left out
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. WCAG 2.1 AA across all owner console screens and both buyer-facing pages (`/go`, `/buy/[token]`): keyboard operability, visible focus, labels + screen-reader support, 4.5:1 text / 3:1 control contrast, 44x44 touch targets, plain-language accessible errors, status not by colour alone, reduced motion respected; verified with existing Playwright + axe scans including both buyer pages; no third-party formal audit in version one (2026-12-18T07:48:40Z)

## Consolidated Summary Confirmation

- Surfaces (Q1): owner chose A — project-scoped owner console screens mapped in US1.4 plus buyer-facing `/buy/[token]` and new `/go` referral-code entry page; legacy `/queue`, `/activity`, `/weekly`, `/sales` are not redesigned.
- Visual system (Q2): owner chose A — console screens use existing charcoal/crimson console tokens and primitives; legacy buyer/sign-in pages use existing `src/ui/tokens.css` tokens and primitives; no new component library.
- Interaction patterns (Q3): owner chose A — explicit confirmation dialogs for destructive/consequential actions (Reject proposal, Publish Offer & Activate Checkout, Unpublish Offer & Disable Checkout, Retry delivery); inline expanding editor for proposal edit; inline card actions for Approve/Reject/Edit; progressive disclosure for long captions/entries; single suggestion slot with Accept/Skip.
- States and feedback (Q4): owner chose A — every screen specifies default, loading (existing Skeleton), empty (existing EmptyState), error (plain-language + retry), success, and partial/unknown states; "not yet measured" for unavailable metrics; "unknown" for unknown spend, never 0/₹0; cap-reached banner exclusively on Dashboard; status by StatusBadge text + icon, never colour alone; aria-live announcements for async outcomes.
- Responsive breakpoints (Q5): owner chose A — mobile-first single column <768px with drawer navigation and stacked Queue cards, tablet 768–1024px condensed two-column where space permits, desktop >1024px persistent sidebar (248px) + content up to 1440px; all interactive controls across console and buyer pages meet 44x44 px minimum touch targets.
- Accessibility (Q6): owner chose A — WCAG 2.1 AA across all owner console screens and both buyer-facing pages (`/go`, `/buy/[token]`): keyboard operability, visible focus, labels + screen-reader support, 4.5:1 text / 3:1 control contrast, 44x44 touch targets, plain-language accessible errors, status not by colour alone, reduced motion respected; verified with existing Playwright + axe scans including both buyer pages; no third-party formal audit in version one.

- Looks correct
- Request changes

[Answer]: Looks correct
