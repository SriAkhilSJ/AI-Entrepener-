# Frontend Components — u1-foundation

Four screens, built as plain React over hand-written CSS with the tokens in `inception/refined-mockups/mockups.md`. No component library (design-system-mapping); the app framework is Next.js (NFR Requirements).

| Screen | Route | Component | Purpose |
|---|---|---|---|
| Sign in | `/signin` | `SignInForm` | email, password, one error line |
| First run | `/setup` | `SetupSteps` | connect prompt, then niche |
| Review queue | `/queue` | `QueueList`, `QueueItemCard`, `RejectInline` | the only place anything is approved |
| Activity | `/activity` | `ActivityList` | timestamped record, empty state |
| Settings | `/settings` | `SettingsForm` | niche and the model block |

## Shared parts

| Part | Used by | Notes |
|---|---|---|
| `AppShell` | all | header, connection status, nav |
| `Banner` | all | disconnected / paused notices, text plus action |
| `EmptyState` | queue, activity | one sentence saying what will appear |
| `Metric` | — | not used in u1 |
| `Button` | all | `primary`, `outline`, `danger`, `disabled` |

## Screen detail

### SignInForm
- Labelled email and password. Submit is the only action.
- Error line is announced; the message says what happened, never a code.
- Rate-limit message names the wait.

### SetupSteps
- Step 1 connection: state text plus one button (`Connect` / `Reconnect` / `Re-authorise`).
- Step 2 niche: one text field, saves on blur.
- No skip: without a connection and a niche there is nothing to approve.

### QueueList
- Cards in a single column on phone, two across from 820px.
- Each card: kind chip, headline (clamped to two lines), the AI's reason in a tinted block, then Edit / Reject / Approve.
- Approve and Reject are the last two stops; the reason is read before them.
- Reject opens `RejectInline` with one required line.
- **Approving opens a time picker** — the schedule is set here and nowhere else.
- **A `missed`, `held`, `reschedule_required` or `unknown` card shows a recovery control**: `Re-time` opens the same picker; an `unknown` card instead asks one question — "Did it post?" with **It posted** (records published) and **It didn't** (then Re-time). Editing is offered on every card except `published` and `applied`.
- Empty state names when the next batch arrives.

### ActivityList
- Ordered list, timestamp then sentence.
- Loading renders `Loading activity…` as a line.
- Empty renders one sentence.

### SettingsForm
- Niche saves immediately, with the line "applies from the next run".
- Model block shows base URL, model name and a masked key.
- **Daily token cap**: a number field with the current value and the month's usage beside it (`usageSummary`), so the cap is visible rather than theoretical.
- Pause state shown with a single line and a Resume button that requires the owner session.

## Interaction rules carried from the spec

| Rule | Where it shows |
|---|---|
| An edit revokes approval | after saving an edit the card shows "needs approval again" |
| A reschedule is refused on an edited item | the time picker explains why rather than failing silently |
| Paused stops everything | the banner is visible on every screen |
| Nothing publishes without a time | the Approve button requires a time before it enables |

## Accessibility

Each screen: one `h1`, landmarks, keyboard path, text-not-colour state, 44px targets, 3:1 control borders, `lang` matching content. Passed before the unit is called done.
