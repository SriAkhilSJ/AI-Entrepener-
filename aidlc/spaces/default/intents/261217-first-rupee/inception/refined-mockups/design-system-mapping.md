# Design System Mapping — 261217-first-rupee

## Sources

- Existing console system: `src/app/console/console.css`, `src/components/console/primitives.tsx`, `src/components/console/shell.tsx`
- Existing legacy system: `src/ui/tokens.css`, `src/ui/*.tsx` (`button.tsx`, `banner.tsx`, `empty.tsx`, `field.tsx`)
- Owner answers: `inception/refined-mockups/refined-mockups-questions.md` Q1–Q6 (all A)
- Stories and requirements: `inception/user-stories/stories.md`, `inception/requirements-analysis/requirements.md`

The design system is **the repo's existing two-system setup** (owner console + legacy buyer/sign-in), with new components built from those primitives. No new design system, component library, icon font or external web font is introduced.

---

## 1. Owner console system (charcoal / crimson)

Loads in the `/console/**` area via `src/app/console/console.css`.

### Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#080708` | page background |
| `--panel` | `#141113` | panels/cards |
| `--line` | `#2b2024` | hairlines/borders |
| `--text` | `#f3eded` | primary text |
| `--muted` | `#a89ba0` | secondary text |
| `--muted-2` | `#8a7c82` | tertiary text |
| `--crimson` | `#ff2e4d` | primary action / attention / focus outline |
| `--crimson-2` | `#ff7086` | links, hover/secondary accent |
| `--deep-red` | `#7a0f1a` | active nav background, gradient depth |
| `--blood` | `#a31424` | pressed/dark gradient |
| `--bone` | `#efe4d2` | headings / strong text on deep red |
| `--champagne` | `#d8b98a` | positive delta |
| `--gold` | `#c9a96a` | eyebrows, small labels, hairlines |
| `--green` | `#5fe0a0` | confirmed/positive state |

### Typography

| Role | Font | Notes |
|---|---|---|
| Headings (`h1`, `h2`, `h3`, brand) | Cormorant Garamond, Georgia, serif | `console-root h1` 2rem; headings only, never financial numerals |
| Body, controls, labels, navigation | Inter, system-ui, -apple-system, "Segoe UI", sans-serif | base line-height 1.5 |
| Financial/metric numerals | Inter with `font-variant-numeric: tabular-nums` | `KpiCard` value; never serif |

### Shape, spacing, focus

- Radius: 8px on nav links, buttons, inputs, panels per existing console CSS.
- Layout: sidebar 248px persistent on desktop; content max-width 1440px; main padding 24px; grid gap ~20px.
- Focus: `2px solid var(--crimson)` outline, `outline-offset: 2px` on links, buttons, inputs, selects, textareas.
- Skip link: `.console-skip-link` (visible on focus).
- Mobile: drawer via `ConsoleShell` with focus trap, Escape closes, focus returns to menu button.

### Existing console primitives reused

| Component | Path | Used for |
|---|---|---|
| `ConsoleShell` | `src/components/console/shell.tsx` | sidebar nav, breadcrumbs, mobile drawer, skip link |
| `Panel` | `src/components/console/primitives.tsx` | section containers with heading/state/actions |
| `KpiCard` | same | Dashboard spend/stage/next-action; metrics |
| `StatusBadge` | same | proposal/offer/delivery/connection state (text + dot, never colour alone) |
| `Banner` | same | warnings/errors/status (role `status`/`alert`) |
| `Skeleton` | same | loading states (`aria-busy`, loading label) |
| `EmptyState` | same | empty states with optional action |
| `InlineChart` | same | spend progress / sparklines with text equivalent |
| `SafeAnchor` | same | safe external source links (`rel="noopener noreferrer nofollow"`) |
| `Money` | same | paise formatting for known values only; callers must not render its default "not enough data" text for unknown spend or missing metrics — use the exact "unknown" (spend/cap state) or "not yet measured" (unavailable metric) strings via a wrapper/label before calling `Money` |
| `Table` | same | version history, metrics/playbook tables with caption + headers |

---

## 2. Legacy buyer/sign-in system (dark charcoal / green)

Loads on `/signin`, `/buy/[token]`, `/go` via `src/ui/tokens.css`.

### Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0f1115` | page background |
| `--surface` | `#171a21` | cards/surfaces |
| `--border` | `#667080` | borders (also controls) |
| `--text` | `#e8eaed` | primary text |
| `--muted` | `#a8b0bd` | secondary text |
| `--accent` | `#22c55e` | primary action/links/focus |
| `--on-accent` | `#07130b` | text on accent |
| `--danger` | `#f87171` | errors/destructive |
| `--warn` | `#fbbf24` | warnings |
| `--radius` | `8px` | corners |
| `--space-1..5` | `4px, 8px, 16px, 24px, 32px` | spacing scale |
| `--label` / `--body` / `--subhead` / `--heading` / `--metric` | `13px / 15px / 18px / 24px / 32px` | type scale |
| `--tap` | `44px` | minimum touch target |
| `--font` | system font stack | no web-font download |

### Existing legacy primitives reused

| Component | Path | Used for |
|---|---|---|
| `Button` | `src/ui/button.tsx` | sign-in, Pay CTA, Continue to offer, Retry/Download actions |
| `Banner` | `src/ui/banner.tsx` | error/warning/status text with action; never colour alone |
| `Empty` | `src/ui/empty.tsx` | empty/coming-soon states |
| `Field` | `src/ui/field.tsx` | labeled inputs (sign-in, referral code) |

### Focus and layout

- `:focus-visible` `2px solid var(--accent)` outline offset 2px.
- Shell max-width `960px` main; narrow sign-in column 360px.
- Existing cards grid `1fr` mobile, `1fr 1fr` at `min-width: 820px` (legacy) where applicable.
- All interactive controls min-height/min-width `var(--tap)` = 44px.

---

## 3. Component mapping by screen

| Screen / new component | Built from existing primitives | System |
|---|---|---|
| Console shell/nav/crumbs | `ConsoleShell` | console |
| Dashboard KPIs + setup progress | `Panel`, `KpiCard`, `StatusBadge`, `Skeleton` | console |
| `CapReachedBanner` | `Banner` (warning/danger, `role="status"`), `Money`/text | console |
| `SetupChecklistCard` | `Panel`, `StatusBadge`, ordered list/link | console |
| `ProposalCard` | `Panel`/card, `StatusBadge`, `Skeleton`, `EmptyState`, buttons | console |
| `RejectProposalDialog` | existing dialog pattern from `shell.tsx` focus trap + modal styles | console |
| `ProposalEditPanel` | `Panel` form fields, `Button`-style console buttons | console |
| `PermissionRequestCard` | `Panel`, `StatusBadge`, buttons | console |
| `RequestDraftButton` | console button styles | console |
| `OfferDecisionCard` | `Panel`, `StatusBadge`, `SafeAnchor`, `Money`, buttons | console |
| `PublishOfferDialog` / `UnpublishOfferDialog` | modal dialog pattern + `StatusBadge` | console |
| `ProductFileVersionPanel` | `Panel`, `Table`/list, `StatusBadge`, file input + button | console |
| `PermissionModeForm` | `Panel`, fieldset/radio group, `Field`-style inputs, button | console |
| `MetricsCard` | `Panel`, `KpiCard`, `Money`, `Skeleton` | console |
| `SuggestionSlot` | `Panel`, `StatusBadge`, evidence list, buttons | console |
| `VerdictPanel` | `Panel` (inside same suggestion slot), buttons | console |
| `EvidenceConfirmationPanel` | `Panel`, `StatusBadge`, fieldset/checkboxes, `Money` | console |
| `DeliveryFailureAlert` | `Banner` (`tone="danger"`, `role="alert"`), `Money`, dialog | console |
| `PlaybookEntry` | `Panel`/article, `StatusBadge`, `SafeAnchor`, "Show more" button | console |
| `ReferralEntryForm` (`/go`) | legacy `Field`, `Button`, `Banner` (error), `Empty` | legacy |
| `BuyerProductPage` (`/buy/[token]`) | legacy `Button`, `Banner`, `Empty`, existing page states | legacy |
| Sign-in (`/signin`) | existing `SigninForm` / `Field`, `Button` | legacy |

---

## 4. Spacing, density and content rules

- Use the existing scales only (console padding/gaps per `console.css`; legacy 4/8/16/24/32).
- One primary action per screen/card section; secondary actions outlined/ghost; destructive actions use danger tone + confirmation dialog.
- Labels above fields; helper text adjacent; plain language for a non-technical owner (no jargon or unexplained acronyms).
- Money shown in ₹ with Indian grouping via existing formatter (`formatPaise` / `Money`) **only when a value is known**; integer paise stored, never floating point in UI logic. Unknown spend renders exactly "unknown" (AC8.1.5, NFR2) and an unavailable metric renders exactly "not yet measured" (AC5.2.2) — never `Money`'s default "not enough data", never 0/₹0. Wrap/label the value before rendering `Money` (for example `{spend === null ? 'unknown' : <Money amountMinor={spend} />}`).
- Status: always text label + icon/dot (`StatusBadge`), never colour alone.
- Copy: plain-language errors say what happened and what to do next; no raw stack traces/secrets; source links labelled with title/publisher/date.

## 5. Motion and iconography

- No animation library. Hover/focus transitions are existing CSS only; optional opacity/transform transitions respect `prefers-reduced-motion: reduce`.
- Icons: inline SVG only (no icon font, no external requests); decorative icons `aria-hidden="true"`.
- Imagery: no external image dependencies required for UI chrome; previews use existing media rendering/placeholder surfaces.
- Fonts: system font stack on legacy pages; console retains existing Cormorant Garamond/Inter declarations without adding new downloads.

## 6. Responsive mapping

The owner's Q5 answer uses mobile/tablet/desktop labels. The actual existing stylesheets implement these exact breakpoints, and all new components inherit them (no new media queries):

| Existing query | Where | What it does | New components affected |
|---|---|---|---|
| Console `max-width: 1180px` | `console.css` | KPI grid becomes 2 columns; layout sidebar 200px | `SetupProgress`, Dashboard KPIs, `MetricsCard`, `SuggestionSlot`, `VerdictPanel`, `EvidenceConfirmationPanel` |
| Console `max-width: 1000px` | `console.css` | `.console-grid-2` becomes 1 column | offer/file/metrics two-column panels |
| Console `max-width: 760px` | `console.css` | layout single column; sidebar hidden; mobile menu shown; main padding 16px; mobile drawer (focus-trapped) | `ConsoleShell` and all console components; Queue cards stack; touch targets ≥44×44 px |
| Console `max-width: 520px` | `console.css` | KPI grid 1 column; main padding 12px | `KpiCard`, `MetricsCard`, stacked card actions |
| Legacy `.cards` `min-width: 820px` | `src/ui/tokens.css` | two-column card grid; below 820px one column | buyer/sign-in cards; `/go`, `/buy/[token]` stay single-column readable measure at all sizes |

The Q5 labels map as: mobile `<768px` → console `≤760px` query (and legacy `<820px` single column); tablet `768–1024px` → console `761–1180px`/`≤1000px` rules; desktop `>1024px` → console default desktop layout. New components add **no new breakpoints**.

### Touch-target gap to fix in existing console CSS (required for AC4.5.9)

`console.css` currently has **no `--tap` token** and two rules fail 44×44 px:
- `.console-button` has `min-height: 44px; min-width: 36px` → change to `min-width: 44px` (and keep `min-height: 44px`).
- `.console-button-icon` (includes the mobile menu button) has `min-width: 36px; min-height: 36px` → change to `min-width: 44px; min-height: 44px`.

Add `--tap: 44px;` to the console `:root` (or use literal 44px) and apply `min-height: var(--tap); min-width: var(--tap)` to every new console button/icon. Legacy pages already define `--tap: 44px` and `.btn` uses `min-height`/`min-width: var(--tap)`. These are the concrete CSS updates the build must make so all interactive controls across `/console/**`, `/go` and `/buy/[token]` meet 44×44 px.

## 7. What is explicitly NOT added (version one)

- No Tailwind/UI kit/component library, no design-token package, no icon font, no paid font or asset service.
- No dark/light theme toggle; existing dark themes remain.
- No new brand colours outside the two token sets above.
- No formal third-party accessibility audit (owner Q6 A) — automated axe checks + checklist apply.
- No motion/audio reels or video UI in version one; media previews reuse existing surfaces.

## 8. Traceability

- Route/screen mapping: US1.4 surface-to-route table and `mockups.md`.
- Component behaviours: `interaction-spec.md` components map to US1–US9 acceptance criteria.
- Accessibility tokens/requirements: `accessibility-checklist.md` (WCAG 2.1 AA, 44×44 targets, contrast, focus, screen reader).
- Compatible with codekb components `u8-console`, `ui`, `app` (`component-inventory.md`).
