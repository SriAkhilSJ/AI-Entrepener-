# Frontend Components — u3-mind

One screen: **`/weekly`** — the Weekly read. u5 embeds it on the dashboard; it is built and tested here first.

## Component hierarchy

```
WeeklyPage (server component)
├── SalesFirstBlock        sales, money, change from last week
├── BottleneckCard         the one named gate, three numbers, one sentence
├── PerPostTable           post, views, clicks  (derived)
├── ChangeCard             what was proposed, why, what counts as success
├── LastChangeCard         improved / flat / worse, with the revert action
└── PauseSummary           only when paused: summary + two choices   (client)
```

Shared components come from u1 (`Button`, `Banner`, `Empty`, `Field`) and the tokens in `tokens.css`. Nothing here re-implements them.

## Props and state

| Component | Props | Local state |
|---|---|---|
| `SalesFirstBlock` | `sales, revenuePaise, deltaFromLastWeek` | none |
| `BottleneckCard` | `gate, thisWeek, previousStage, bestWeek, sentence` | none |
| `PerPostTable` | `posts[]` | none |
| `ChangeCard` | `change` | none |
| `LastChangeCard` | `change`, `outcome` | `confirmingRevert` |
| `PauseSummary` | `pausedAt`, `summary` | `confirmingStop` |

## Interaction flows

**Reading the week.** The page is server-rendered from the stored analysis. If no analysis exists yet, it shows one empty state: "The first reading appears on Monday. Until then, the queue is the record."

**Reverting a losing change.** `LastChangeCard` offers one action when the outcome is `worse`: **Propose the revert**. It creates a `plan_change` item in the queue — it does not apply anything. The revert still needs the owner's approval like any other change.

**While paused.** `PauseSummary` replaces the page's normal opening: what was tried, what was spent, what got attention, then exactly two choices — **Change the niche** (opens the niche field) and **Stop** (records the owner's decision and keeps everything readable). There is no third option and no "resume" buried in it; resuming is the same two choices, because "change the niche" *is* the way back.

## Form validation

| Field | Rule | Message |
|---|---|---|
| niche (when changing) | required, 3–120 characters | "Say the niche in a few words." |
| stop confirmation | one line of reason required | "One line on why you're stopping keeps this honest." |

## API integration points

| Call | Route | Use |
|---|---|---|
| `GET /weekly` (server) | reads `WeeklyAnalysis` + `PlaybookEntry` | the page |
| `POST /api/run` | triggers `run` now | u5's button calls this; the route lives here |
| `POST /api/plan-change` | the revert proposal, and niche change | queue items only, never an applied change |

All three require an owner session (u1's `requireOwner`).

## Accessibility

- Sales are the first heading on the page, because they are the first thing to read.
- The bottleneck is one sentence plus a table with headers, not a chart with colour.
- The pause summary's two choices are the only focusable actions in that block.
- The page joins the CI `axe` scan at WCAG 2.1 AA.
