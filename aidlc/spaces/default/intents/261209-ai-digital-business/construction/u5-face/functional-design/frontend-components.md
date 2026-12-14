# Frontend Components — u5-face

Two surfaces: the dashboard and the export on Settings. Everything else is an embed.

## Dashboard hierarchy

```
DashboardPage (server component, one data pass)
├── MoneyBlock            this week, lifetime, sales, refunded
├── ReachBlock            views, likes, comments, follows, clicks, saves + the clicks definition
├── WaitingBlock          the count, linking to /queue
├── TodayList             one line per action, newest last
├── WeeklyReadEmbed       u3's screen, rendered by its own route
├── SalesEmbed            u4's screen, rendered by its own route
└── RunNowButton          client; disabled while paused   (client)
```

| Component | Props | Notes |
|---|---|---|
| `MoneyBlock` | `weekPaise`, `lifetimePaise`, `sales`, `refunded` | four numbers, biggest first; paise formatted as ₹ |
| `ReachBlock` | `views, likes, comments, follows, clicks, saves` | one definition line under the heading, always visible |
| `WaitingBlock` | `waiting`, `cap` | "3 waiting" links to `/queue`; at the cap it says so |
| `TodayList` | `entries[]` | newest last; an empty day says "nothing yet today" |
| `WeeklyReadEmbed` | `analysisId` | renders u3's component, no re-implementation |
| `SalesEmbed` | none | renders u4's screen, attention list included |
| `RunNowButton` | `paused`, `onStarted` | disabled with a sentence while paused |

## The embed rule

The Weekly read and the Sales screen are **imported as components**, not iframed and not copied. Their data loaders run under the dashboard's own request, so the page still renders in one pass. If either is slow, the dashboard shows its own block skeleton rather than waiting for the whole page.

## Interaction flows

**Run now.** Press → `POST /api/run` → one sentence replaces the button's label for a moment → the page reloads the waiting count. If the run takes longer than a few seconds, the button shows "working…" and the sentence arrives on reload.

**Waiting count.** Clicking it goes to `/queue`. The number and the queue's card count come from the same u1 function, so a mismatch is impossible by construction.

**Export.** On Settings: press → the browser downloads the file → a line says "exported 412 records" and names what is in it.

## Accessibility

- The dashboard's `h1` is "This week"; money is the first `h2` after it.
- Every number has a visible label; no icon-only figures.
- The Run now button is reachable by keyboard and announces its result in a live region.
- Colour is never the only signal: a refunded sale says "refunded" in words.
- The whole dashboard is scanned at WCAG 2.1 AA in CI, and the first-paint budget is measured on a throttled phone profile.

## What this unit deliberately does not do

It does not compute a number, hold state, or call a platform. It reads four things and renders them in the order a person reads them.
