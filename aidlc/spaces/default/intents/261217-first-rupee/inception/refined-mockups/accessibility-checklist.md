# Accessibility Compliance Checklist — 261217-first-rupee

## Scope and standard

- **Standard:** WCAG 2.1 AA across **all owner console screens** (`/signin`, `/console/approvals`, `/console/projects/[projectId]`, `/console/projects/[projectId]/brain`, `/console/projects/[projectId]/studio`, `/console/settings`) and **both buyer-facing pages** (`/go`, `/buy/[token]`).
- **Verification:** existing Playwright browser specs with axe accessibility scans, extended to include both buyer pages `/go` and `/buy/[token]` (US4.5 AC4.5.17); plus the manual checks below. **No third-party formal audit in version one** (confirmed Q6 A).
- **Owner decisions:** Q5 A responsive (mobile-first `<768px`, tablet `768–1024px`, desktop `>1024px`, all interactive controls ≥44×44 px); Q6 A WCAG 2.1 AA baseline, reduced motion respected.
- **Source requirements:** US1.5, US4.5 (AC4.5.1–AC4.5.19), US6.1, US5.3, NFR6; `mockups.md`, `interaction-spec.md`, `design-system-mapping.md`.

## Global checklist (applies to every screen)

### Keyboard and focus

- [ ] Every function is reachable and operable using only the keyboard (AC4.5.1; buyer pages AC4.5.11–AC4.5.12).
- [ ] Tab order is logical and follows visual order (AC4.5.3).
- [ ] Visible focus indicator on every interactive element: console `2px solid var(--crimson)` offset 2px; legacy `2px solid var(--accent)` offset 2px.
- [ ] Skip-to-content link on console screens and on buyer pages/sign-in where a header/nav exists.
- [ ] Dialogs trap focus, close on Escape (cancel), and return focus to the invoking control on close (Reject proposal, Publish Offer & Activate Checkout, Unpublish Offer & Disable Checkout, Retry delivery, mobile nav drawer).
- [ ] No keyboard trap; no hover-only or drag-only interaction; no keyboard shortcut without a single-key alternative.

### Labels, semantics and screen reader

- [ ] Every control has a visible label and accessible name (AC4.5.6; buyer pages AC4.5.13).
- [ ] Headings in correct hierarchical order (`h1` once per screen, then `h2`/`h3`) and landmarks `header`/`nav`/`main`/`footer` present.
- [ ] Screen-reader support: controls announced with role, name, state; errors announced (`role="alert"`); async results announced via `aria-live="polite"` status region; live-region messages are meaningful and not noisy.
- [ ] Status is never shown by colour alone — `StatusBadge` text + dot/icon or plain text labels (`Pending`, `Approved`, `Rejected`, `Published`, `Unpublished`, `not yet measured`, `unknown`) (AC4.5.7).
- [ ] Form errors are plain-language and associated with their fields (`aria-describedby`, `aria-invalid=true`); errors are accessible on buyer pages too (AC4.5.8, AC4.5.15).
- [ ] Inline validation does not rely on placeholder text; labels stay above fields.

### Contrast

- [ ] Text contrast meets 4.5:1 (AC4.5.4; buyer pages AC4.5.14): console `--text`/`--bone` on `--bg`/`--panel`; legacy `--text` on `--bg`/`--surface`; `--muted` only where existing styles meet 4.5:1; never low-contrast placeholder as sole text.
- [ ] Control and focus indicator contrast meets 3:1 (AC4.5.5; buyer pages AC4.5.14): borders `--line` / `--border`, buttons, inputs, focus rings, `--crimson`/`--accent` focus outlines.
- [ ] Banner/alert tones (warning `--warn`, danger `--danger`, console warning/danger) verified at ≥4.5:1 for text on their tinted background.

### Touch targets and responsive

- [ ] Touch targets are at least 44×44 px for interactive controls: all console screens (AC4.5.9), `/go` (AC4.5.18), `/buy/[token]` (AC4.5.19), including Queue quick-approval actions and mobile nav drawer (AC4.5.10).
- [ ] **Existing console CSS fix applied:** add `--tap: 44px` to `console.css` (or use literal 44px), change `.console-button` `min-width: 36px` → `44px` (keep `min-height: 44px`), and change `.console-button-icon` (mobile menu button) from `36×36` → `min-width: 44px; min-height: 44px`; new console controls enforce 44×44 px minimum on both dimensions. Legacy `src/ui/tokens.css` already defines `--tap: 44px` and `.btn` enforces it.
- [ ] Mobile (console `max-width: 760px` / legacy single column below 820px): single column, no horizontal scroll, stacked Queue cards allow quick approve/reject (AC4.5.10); drawer navigation keyboard operable and focus-trapped.
- [ ] Tablet (console `761–1180px`, with `≤1000px` stacking `.console-grid-2`): condensed layout usable; no control smaller than 44×44 px.
- [ ] Desktop (console `>1024px` default layout): persistent sidebar; content up to 1440px; comfortable reading measure.
- [ ] Buyer pages `/go` and `/buy/[token]` responsive and usable on mobile (AC4.5.16); they inherit existing legacy media queries and add no new breakpoints.

### Motion and media

- [ ] `prefers-reduced-motion: reduce` disables non-essential transitions/animations; information never depends on motion.
- [ ] No auto-playing audio/video in version one UI; no flashing content.

### Plain language and content

- [ ] Copy is plain language for a non-technical owner; errors say what happened and what to do next; no raw stack traces or secrets/tokens shown.
- [ ] Source links are descriptive and open safely (`SafeAnchor`: `rel="noopener noreferrer nofollow"`); dates in IST where relevant.
- [ ] Missing/unknown values are explicit text ("not yet measured", "unknown"), never 0/₹0 or blank ambiguity.

---

## Per-screen checklist

### 1. Sign-in (`/signin`)

- [ ] `h1` "Sign in"; header/main/footer landmarks; keyboard entry point is the Email input; separate visible labels "Email" and "Password"; visible focus on inputs and button; error announced with `role="alert"` and fields kept.
- [ ] Successful sign-in lands on `/console/approvals` (Queue per US1.1); touch targets ≥44×44 px; mobile single column; no sign-up link/second-account path.
- [ ] Axe scan passes on `/signin`.

### 2. Queue (`/console/approvals`)

- [ ] `h1` "Content queue"; keyboard entry = skip link then first card's Approve button; card actions labelled; status by text + icon.
- [ ] Reject dialog and inline edit panel: focus trap/return, Escape cancels, labels on all fields, failed self-evaluation checks visible as text list.
- [ ] PermissionRequestCard: action/scope/expiry text; decision result announced.
- [ ] RequestDraftButton: visible label; disabled reason exposed in text and associated via `aria-describedby`; refusal announced.
- [ ] Long captions truncate with an accessible "Show more" button (`aria-expanded`).
- [ ] Mobile: stacked cards, quick approve/reject with ≥44×44 px targets (AC4.5.10).
- [ ] Axe scan passes on `/console/approvals` with pending, rejected, edit and permission-card fixtures.

### 3. Dashboard (`/console/projects/[projectId]`)

- [ ] `h1` "Loop status"; headings in order; progress bars/cap meters have text equivalents and labels.
- [ ] `CapReachedBanner` role `status`/`alert`, text states cap and behaviour; spend "unknown" shown in text; banner appears only on Dashboard.
- [ ] Setup checklist: ordered list, done/pending as text, links ≥44×44 px.
- [ ] Mobile single-column KPI cards; no horizontal scroll.
- [ ] Axe scan passes on Dashboard fixtures (daily cap, lifetime cap, unknown spend, first-run).

### 4. Research & Offer (`/console/projects/[projectId]/brain`)

- [ ] `h1` "Research & Offer"; descriptive source links with dates; unknowns labelled as text (never fabricated numbers).
- [ ] Offer actions keyboard operable with visible focus; Publish/Unpublish dialogs are labelled modals with focus trap, Escape cancel and focus return.
- [ ] Precondition checklist for publish is readable text; disabled action reason associated with button; status announced.
- [ ] Mobile: stacked cards, controls ≥44×44 px.
- [ ] Axe scan passes on Brain screen fixture.

### 5. Published & Metrics (`/console/projects/[projectId]/studio`)

- [ ] `h1` "Published & Metrics"; numbers have labels and units; "not yet measured" read in text; checkboxes have visible labels.
- [ ] `SuggestionSlot` shows evidence/source metrics/reasoning/expected outcome in readable text before Accept/Skip; result announced.
- [ ] `VerdictPanel` rendered in the same slot; not a duplicate suggestion; text complete and readable.
- [ ] `DeliveryFailureAlert` `role="alert"`; Retry delivery opens an accessible confirmation dialog; error/retry results announced.
- [ ] `EvidenceConfirmationPanel`: fieldset/legend, labelled checkboxes, negative reason radio + text field, result announced.
- [ ] Mobile: stacked panels; action buttons ≥44×44 px.
- [ ] Axe scan passes on Studio/Published & Metrics fixtures (metrics, delivery failed, verdict, evidence).

### 6. Playbook (`/console/projects/[projectId]/brain` read-only)

- [ ] `h1` "Playbook"; headings in order; read-only (no Accept/Skip actions here); "Show more" toggle has `aria-expanded` and keyboard access.
- [ ] Evidence rows readable as text (payment, delivery, owner confirmation, timing).
- [ ] Mobile stacked; ≥44×44 px controls.
- [ ] Axe scan passes on Playbook fixture.

### 7. Settings (`/console/settings`)

- [ ] `h1` "Settings"; permission radio group uses `fieldset`/`legend`; helper text explains each mode in plain language; keyboard arrows move radio group, Tab to Save, Enter/Space activate.
- [ ] Connection groups have visible labels and fieldset/legend; Reconnect/Connect buttons keyboard accessible; error messages associated with fields.
- [ ] No cap-reached banner here; cost caps are read-only text/bar with text equivalent.
- [ ] Mobile single column; all controls ≥44×44 px.
- [ ] Axe scan passes on Settings fixtures (default, disconnected, missing insights permission).

### 8. Product-file upload/approval (`/console/projects/[projectId]/studio`)

- [ ] File input has a visible label and accessible name; upload/approve controls keyboard operable; version history table/list has headers/caption.
- [ ] Status "approved/pending/superseded" shown in text; approval/failure announced; error message plain-language.
- [ ] Mobile stacked controls ≥44×44 px.
- [ ] Axe scan passes on Product-file fixture.

### 9. Buyer product page (`/buy/[token]`)

- [ ] `h1` offer title; landmarks header/main/footer; keyboard entry = Pay button or first focusable on coming-soon; focus visible; price and action labelled in text (US6.1 AC6.1.4).
- [ ] Keyboard navigation and visible focus on every function (AC4.5.12); labelled controls + screen-reader support (AC4.5.13); contrast 4.5:1 text / 3:1 controls (AC4.5.14).
- [ ] Errors (payment failed, delivery failed) accessible and plain-language (AC4.5.15); state changes announced via live region.
- [ ] Mobile responsive and usable (AC4.5.16); touch targets ≥44×44 px (AC4.5.19).
- [ ] Coming-soon state has no Pay CTA and is a single defined state, not 404.
- [ ] Axe scan passes on `/buy/[token]` fixtures (published, coming soon, payment ready, delivery failed).

### 10. Referral entry (`/go`)

- [ ] Keyboard navigation and visible focus on every function (AC4.5.11); labelled control + screen-reader support (AC4.5.13); contrast 4.5:1 text / 3:1 controls (AC4.5.14).
- [ ] Invalid/expired code error is accessible, plain-language, associated with the input (`role="alert"`, `aria-describedby`, `aria-invalid`), and allows correction (AC4.5.15).
- [ ] Empty submit shows the guidance message associated with the code input, keeps [Continue to offer] available, and presents the distinct secondary control **[Continue without a code]** with a visible label; activating it proceeds with empty attribution recorded unattributed (AC5.3.5).
- [ ] Mobile responsive and usable (AC4.5.16); touch targets ≥44×44 px for both buttons and the input (AC4.5.18).
- [ ] Unpublished offer → accessible coming-soon state.
- [ ] Axe scan passes on `/go` fixtures (default, invalid code, unpublished offer).

### 11. Referral click-out (`/go/[token]`)

- [ ] No interactive UI to assess; redirect carries no inaccessible content. Keep separate from `/go`.

---

## Verification plan

| Check | How | Gate |
|---|---|---|
| Automated axe scans across all screens incl. `/go` and `/buy/[token]` | Playwright browser specs with axe against PGlite fixtures; extend existing suite to include both buyer pages (AC4.5.17) | CI `npm run ci` (e2e stage) |
| Keyboard-only walkthrough of Queue approval, edit, reject, permission card, offer publish/unpublish, suggestion Accept/Skip, evidence confirm, `/go` code entry, `/buy/[token]` payment | Manual/Playwright keyboard steps | Build & Test review; UX acceptance |
| Contrast spot checks | Contrast tokens/axe color-contrast rule on text, controls, banners, focus rings | CI axe + design check |
| Touch-target audit | Verify interactive controls ≥44×44 px on console screens (after the `.console-button`/`.console-button-icon`/`--tap` CSS fix), `/go`, `/buy/[token]` in mobile viewport | Playwright mobile viewport assertions |
| Screen-reader smoke pass | Announce headings, status changes, errors, dialog focus and return | Manual checklist at Build & Test |
| Reduced motion | Emulate `prefers-reduced-motion: reduce`; no essential info lost | Manual/Playwright check |
| No formal third-party audit | Recorded as out of scope for version one (owner Q6 A) | Scope fence |
