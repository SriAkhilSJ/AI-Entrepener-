# Refined Mockups

**Visual source:** `ideation/rough-mockups/mockup.html` — six screens, approved. This document records the refined decisions; the HTML is the pixel reference.

## Sources

- [rough] `ideation/rough-mockups/wireframes.md`, `user-flow.md`, `mockup.html`
- [stories] `inception/user-stories/stories.md`
- [requirements] `inception/requirements-analysis/requirements.md`
- [practices] `inception/practices-discovery/team-practices.md`

## Design direction

Charcoal surface, deep red and glowing crimson, champagne-gold hairlines, Cormorant Garamond display, Inter body, JetBrains Mono for tables. Premium, calm, high-contrast. The product should impress by the quality of its work, not by how little it spends.

## Screen inventory

| # | Screen | Purpose | Stories |
|---|---|---|---|
| 1 | Portfolio | All projects, combined money, reach, weakest gate, waiting count | US2, US11 |
| 2 | Approvals | One cross-project queue: caption, `#ad`, listing, price, link, plan change | US3, US15 |
| 3 | Project | Performance, Open-only queue, Brain panel, Instagram, budget | US2, US3, US7, US8, US11 |
| 4 | Content studio | Reel, carousel and image drafts; Open, not Approve | US7, US3 |
| 5 | Business Brain | Core, signals with formula, memory, last decision, conversation | US4, US15 |
| 6 | Create a project | Mode A/B, niche, four business models, connect | US1, US17 |

## Screen 1 — Portfolio

- **Above the fold:** greeting + date; total revenue (month + lifetime), total profit, active projects, total leads; reach, weakest gate and waiting count as a signal line.
- **Projects:** rows with thumbnail, name, Instagram followers, tags, sparkline, revenue, growth, start/pause toggle, item-specific More.
- **Charts:** revenue area chart (30 days) and project-performance donut (37%, matching the legend).
- **Rail:** AI Business Brain with chat input and portfolio budget; Today's AI activity; Upcoming actions.
- **Sidebar:** brand, navigation (Portfolio, Projects, Brain, AI Activity, Analytics, Approvals, Notifications, Settings) and the Brain card with a live waveform; reduced motion stops the waveform.
- **States:** empty ("Create your first project"), loading skeleton, error banner naming the failed read; weakest gate shows "not enough data yet" when there is none.

## Screen 2 — Approvals

- **One queue across projects.** Each card shows project, type, age, caption preview, `#ad` disclosure, listing price, real `/go` or `/buy` link, and any plan/niche change with evidence.
- **Actions:** Approve / Edit / Reject. Approve binds to the current version (content hash). Edit returns the item to Waiting with the approval invalidated. Reject requires one line of reason.
- **Listing:** what is sold, price, what the buyer receives, checkout link; approving prepares the product, publishing waits for the Instagram connection.
- **Plan change:** one change, its evidence and confidence; a niche change is proposed, never silent.
- **States:** 0 items ("Nothing waiting"), paused project (items held), connection missing (publishing blocked), rejection reason required.

## Screen 3 — Project

- **Header:** name, niche, model tag, lifecycle control, Open Instagram.
- **KPI:** revenue, reach, clicks (three sources kept separate), conversions.
- **Queue:** Open-only; approval happens on Approvals.
- **Brain panel:** compact, with evidence and one plan-change action.
- **Instagram panel:** connected handle, token expiry, Reconnect; states connected / token-expiring / reconnecting / reconnect-failed.
- **Budget panel:** portfolio ₹486 / ₹500 lifetime; this project ₹4.20 / ₹10 today; reset 00:00 IST.

## Screen 4 — Content studio

- One idea, three formats, one queue. Reel, carousel, image cards with preview, format line and **Open**.
- **Local rendering is the guaranteed path**; Canva is preferred when OAuth, entitlement and export testing pass. AT38 proves a reel and carousel with Canva disabled.
- **States:** rendering (progress), render failed (plain reason + retry), opened (moves to Approvals), approved (shows scheduled).

## Screen 5 — Business Brain

- Glowing crimson core, three slow rings, scanline; one H1; the orb is `aria-hidden`.
- **Signals:** market, content, offer and budget, each with inputs, a 7-day window and a formula; no invented number.
- **Memory:** patterns with evidence and source; the niche rule; affiliate-first.
- **Conversation:** evidence-backed answers; facts, estimates, hypotheses and creative suggestions are labelled differently.
- **Last decision:** objective, hypothesis, evidence, expected, actual, evaluation, next.

## Screen 6 — Create a project

- **Starting mode:** Mode A (new business: name, niche; the AI researches and may challenge) or Mode B (connect an existing professional account; the AI reads posts, reels, insights and offers).
- **Business model:** Affiliate / Digital product / Content creation / Both — "Both" means affiliate and/or product alongside content revenue, each item still a separate decision.
- **Niche:** type it, or let the AI propose three with a buyer, an offer and a source.
- **Connect:** optional at creation; a project without its own account stays not connected and cannot publish.
- **Form:** a modal dialog (`role="dialog"`, focus trapped, Escape closes, focus returns to the trigger). States: idle; validating (name and niche required); creating; created; error (name taken, niche empty, connect failed) with the field named and the entered values kept.

## Settings & Controls (utility view)

The six core screens stay unchanged. **Settings** is a utility view reachable from the sidebar; it holds the owner's controls:

| Control | What it shows |
|---|---|
| Autonomy | Advisory / Assisted / Autonomous, with the exact effect of each; public actions still need approval |
| Spending caps | Portfolio ₹x / ₹500 lifetime; this project ₹x / ₹10 today; reset 00:00 IST; the three cap choices |
| One-operation approvals | Pending over-cap authorizations with owner, amount, reason and time |
| Providers | Model, video, image/design, search and renderer; a quality-first switch with the evaluation result |
| Security | Owner account, 30-day session, 5 failed attempts/min, audit log |
| Instagram | Per-project connection state and Reconnect |
| Data | Export and deletion, with the retention rule |

**Settings states:** save-in-progress; save-failed with the previous value retained and named; provider switch evaluating, then applied or refused; export/deletion running, complete or refused.

## Quality-first interface

Before an expensive operation, a panel shows **provider, estimated cost, expected benefit and the quality evaluation**. A provider switch is offered only with that evaluation; the interface never suggests an inferior provider to save money. The chosen provider is recorded with the operation.

## States

| State | Where | What the owner sees |
|---|---|---|
| Empty | portfolio, queue, activity | a first-action panel; "nothing waiting"; "no activity yet" |
| Loading | dashboard, queue | skeleton rows; no flash of zero |
| Error | any read | a banner naming the failure; stored values marked "last updated" |
| Populated | all | the normal screen |
| Paused | project | queue held; nothing publishes; resume |
| Disconnected | project | banner; publishing blocked; reconnect |
| Pending approvals | portfolio / Approvals | count and the items |
| Budget exhausted | project / Brain | the reason; wait / one over-cap / raise |
| Failed job | studio / Brain | plain reason + retry |
| Render failure | studio | reason + retry; local fallback |

## Typography

Cormorant Garamond for display and section headings only. Inter for body, controls, tables and every financial metric; JetBrains Mono for tabular data. The approved visual's display serif is kept for headings, not for numbers.

## Accessibility (WCAG 2.1 AA)

- **Floor:** WCAG 2.1 AA on every screen, including Settings.
- **Contrast:** body text ≥ 4.5:1; large headings ≥ 3:1; borders, focus rings and chart lines ≥ 3:1. The charcoal/crimson/gold palette is checked with a contrast tool before build.
- **Focus:** a 2px crimson outline with 2px offset on every control, including the switch, tabs and icon buttons.
- **Keyboard:** portfolio → Approvals → approve/edit/reject → project → Settings → export; the menu button toggles the sidebar; the modal and drawer trap focus, close on Escape and return focus to the trigger.
- **Text alternatives:** the revenue chart, performance donut and sparklines carry `role="img"` and a text label with the numbers.
- **Reduced motion:** `prefers-reduced-motion` stops the orb, rings, scanline and waveform.
- **Target size:** 44px minimum for touch controls; icon buttons 36–44px.
- **Status:** a dot **and** a word; no meaning by colour alone.

## Responsive

| Width | Behaviour |
|---|---|
| >1180px | 4 KPI columns; project/queue + rail; 3-column studio |
| 1000–1180px | 2 KPI columns; rail below; 2-column studio; search hidden |
| 760–1000px | Sidebar visible; compact queue; 2-column studio |
| <760px | Sidebar drawer; 1 column; project revenue stays on the row; Brain sizes to content |
| <520px | KPI strip one column; model grid one column |

## What this stage does not do

It does not change the product scope or the 19 stories. It makes the approved visual implementable: tokens, interactions, states and accessibility.
