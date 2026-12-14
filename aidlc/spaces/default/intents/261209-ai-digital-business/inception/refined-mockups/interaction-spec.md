# Interaction Spec

## Global

- **Navigation:** Portfolio, Projects, Brain, AI Activity, Analytics, Approvals, Notifications, Settings. The sidebar collapses on desktop (menu button or ×) and becomes a drawer on mobile with a scrim, `aria-expanded` and Escape to close.
- **Breadcrumb:** Workspace / Portfolio, Workspace / Approvals, Workspace / <Project> / <View>.
- **Project switcher:** the sidebar Projects item opens the portfolio; a project row opens the project. The last project is remembered per session.

## Approval

| Action | Behaviour |
|---|---|
| Open | From Approvals only; the project queue and studio cards open the item there so the caption, disclosure, price and link are visible before a decision. |
| Approve | Binds to the current version (content hash). Publishes at the scheduled time. |
| Edit | Opens the editor; saving invalidates the approval and returns the item to Waiting. |
| Reject | Requires one line of reason; the next run redrafts from it. |
| Plan change | One change with evidence and confidence; a niche change needs owner approval. |
| Paused project | Waiting and approved-but-unscheduled items are held, not published; on resume they return to Waiting. |

## Spending caps

- **Default:** calls run while the portfolio lifetime is under ₹500 and the project's daily spend is under ₹10.
- **Daily reached:** that project's calls stop until 00:00 IST; the owner sees the remaining time and amount.
- **Lifetime reached:** all new default-budget calls stop; data and schedules are preserved; the exact reason and remaining budget are shown.
- **Owner choices:** **Wait**, **authorize one specific over-cap operation** (records owner, amount, reason, timestamp), or **raise the cap** (a separate audited setting). A one-off does not change the default or unblock other operations.
- **Never:** silently downgrade a provider or overspend.

## Instagram connection

| State | What the owner sees |
|---|---|
| connected | handle, token expiry, Reconnect |
| token-expiring | warning with the expiry date |
| reconnecting | progress, publishing blocked |
| reconnect-failed | plain reason + retry |
| not connected | banner; publishing blocked; project cannot publish |

A reconnect restores publishing; a retry is idempotent and never double-posts.

## Async jobs

- A request returns a visible status within 60s.
- Long jobs (video render, research) show progress, then success, timeout, failure or retry.
- A failed job keeps its inputs and offers retry; it never silently drops.

## Create a project

1. Choose Mode A or Mode B.
2. Mode A: name + niche (type or pick from three proposals); Mode B: connect the account first.
3. Choose Affiliate / Digital product / Content creation / Both.
4. Optionally connect Instagram.
5. Create → the first run starts; the project opens with the Brain.

**Surface:** a modal dialog, not a page; it is not a breadcrumb destination. **States:** idle, validating, creating, created, error (name taken, niche empty, connect failed) with the field named and the entered values kept.

## Settings & controls

- **Autonomy:** a segmented control (Advisory / Assisted / Autonomous); the effect of each is shown inline; a change is audited.
- **Caps:** portfolio lifetime and per-project daily, with the reset time; the three cap choices (wait / one over-cap / raise).
- **One-operation approvals:** a list of pending over-cap authorizations; each shows owner, amount, reason and time; approve or deny.
- **Providers:** model, video, image/design, search and renderer; switching shows the quality evaluation and is a configuration change, never a rewrite.
- **Security:** owner account, 30-day session, 5 failed attempts/min, audit log.
- **Instagram:** per-project connection state and Reconnect.
- **Data:** export format and deletion, with the retention rule.

**Settings states:** save-in-progress; save-failed with the previous value retained and named; provider switch evaluating, then applied or refused; export/deletion running, complete or refused.

## Quality-first operation

Before an expensive operation, show **provider, estimated cost, expected benefit and the quality evaluation**. The owner can proceed, change the plan, or switch provider only on that evaluation. A one-off authorization is recorded; it never changes the default caps or unblocks other operations. The UI never suggests an inferior provider to save money.

## States

| Situation | Behaviour |
|---|---|
| Empty portfolio | one "Create your first project" panel |
| Empty queue | "Nothing waiting — the next run is at 04:00 IST" |
| No measured data | weakest gate, ROI and weekly analysis show "not enough data" |
| Loading | skeleton rows; figures do not flash zero |
| Read failure | stored values marked "last updated", banner, logged |
| Publish failure | item stays with the plain reason and retry |
| Download link | expires after 7 days; max 5 downloads |

## Keyboard and focus

- Every control is reachable; focus is visible (crimson outline).
- The modal traps focus, closes on Escape, returns focus to the trigger.
- The drawer traps focus while open and returns focus to the menu button.
- Tabs use `role="tablist"` / `role="tab"` / `aria-selected`.

## Accessibility

WCAG 2.1 AA on every screen. Body text 4.5:1, large text 3:1, non-text controls and chart lines 3:1. A 2px crimson focus ring on every control. Full keyboard path through Portfolio → Approvals → Project → Settings; modal and drawer trap focus and close on Escape. Revenue chart, donut and sparklines carry `role="img"` and a text label. Reduced motion stops the orb, rings, scanline and waveform. Touch targets ≥ 44px. Status is a dot **and** a word.

## Motion

- Orb and rings animate only when `prefers-reduced-motion` is not set.
- No essential information depends on motion or colour.
