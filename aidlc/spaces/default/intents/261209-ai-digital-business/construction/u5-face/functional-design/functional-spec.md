# Functional Specification — u5-face

**Unit purpose:** answer "is this working?" in five seconds. Money first, then reach, then what is waiting, then what happened today — and an honest export you can hand to an accountant or a friend.

**Stories this unit implements:** US10.1–US10.4 (the dashboard), US15.1 (export), US15.2 (three seconds), US15.3 (accessibility).

**Kind:** `ui`. This unit owns **no entities and no rules of its own** — it reads what u1, u3 and u4 already store, embeds their screens, and adds nothing to the record. That is deliberate: a dashboard that computes its own numbers is a dashboard that disagrees with the ledger.

**Sources:** `inception/units-generation/unit-of-work.md` (u5-face and its done-when), `inception/requirements-analysis/requirements.md` (FR10, FR11, FR15), `inception/domain-design/components.md` (InsightBoard), `inception/refined-mockups/mockups.md` (the approved dashboard), `inception/contract-design/contract-summary.md` (C8 the money summary, C12 the chronicle).

---

## 1. What it adds

| Surface | Content |
|---|---|
| `/` (dashboard) | the money block, the reach block, the waiting count, today's activity, and the **Run now** button |
| `/settings` (export) | the export action and what the file contains |
| nothing else | the Weekly read is u3's screen, the Sales screen is u4's — both embedded, never rebuilt |

## 2. The dashboard, in reading order

1. **This week, lifetime, sales, refunded.** Four numbers, largest first. Money is the first thing on the page because it is the first thing the owner wants.
2. **Reach, last seven days.** Account-wide views, likes, comments, follows, clicks and saves, with one line defining "clicks" on screen: *people who opened a link in a post*.
3. **Waiting for you.** The queue count, linking to `/queue`, and it must match the queue's own contents exactly (it reads the same count u1 keeps).
4. **Today.** One line per action, newest last, with a link to the full Activity list.
5. **This week's reading.** u3's Weekly read, embedded.
6. **Sales.** u4's Sales screen, embedded — including any PAID, NOT DELIVERED row, which keeps its position at the top of that block.
7. **Run now.** One button; it triggers u3's run and reports what happened in one sentence.

```mermaid
flowchart TD
    A["Money: this week, lifetime, sales, refunded"] --> B["Reach: 7 days, clicks defined"]
    B --> C["Waiting for you: the queue count"]
    C --> D["Today: one line per action"]
    D --> E["u3's Weekly read (embedded)"]
    E --> F["u4's Sales screen (embedded)"]
    F --> G["Run now"]
```

## 3. Where every number comes from

| Number | Read from | Never |
|---|---|---|
| money | u1's fold over the money facts (M1–M5) | a sum computed in the page |
| reach | u1's stored reach snapshots, last seven days | a live platform call |
| clicks | u4's click-outs, counted by u1's fold | a platform metric |
| waiting | u1's `waitingCount()` | a `select count(*)` in the page |
| today's activity | u1's chronicle for the current IST day | a cache |

**One rule, stated once:** if two screens ever disagree about a number, the bug is the screen that computed it. This unit computes nothing.

## 4. Workflow — the dashboard load

1. Read the fold, the snapshots, the count and the day's chronicle — four reads, all indexed.
2. Render server-side, in the order of §2.
3. After the response is sent, ask u2's read handler for a refresh if it is due — so a fresh visit can show fresh reach, and the page itself never waits.

## 5. Workflow — Run now

1. The owner presses it.
2. The route calls u3's run with `trigger: manual` and awaits the result.
3. One sentence back: "3 drafts waiting" or "nothing today — the reason is in Activity" or "the run couldn't finish: <reason>".
4. The page reloads the queue count.

While the AI is paused, the button is disabled with the sentence "paused — see this week's reading", because a run that cannot start is a button that should not invite a press.

## 6. Workflow — export

1. The owner presses **Export** on Settings.
2. The app produces one JSON file containing: drafts (queue items and their decisions), sales, refunds, click-outs, activity, reach snapshots, and the weekly readings.
3. The download is named `ai-founder-export-<YYYY-MM-DD>.json` and is generated on demand, never stored on the server.
4. A note in the response says what is in it and what is not.

| In the export | Not in the export |
|---|---|
| every record this app made | the Instagram token, the provider keys, any secret |
| the buyer's provider reference, as stored | card data (never stored) |
| the chronicle, complete | nothing is summarised or rounded |

## 7. Error handling

| Situation | The owner sees |
|---|---|
| the database is unreachable | one banner naming it, and the last known numbers are not shown rather than shown stale |
| the fold is empty (a new install) | zeros with one sentence: "nothing has happened yet — approve something in the queue" |
| the read refresh fails | nothing on the dashboard; reach is simply as fresh as the last snapshot |
| the run fails | one sentence with the reason, and the queue is unchanged |
| the export fails | one sentence, no partial file |

## 8. Acceptance

| ID | Criterion |
|---|---|
| AC10.1.1 | The first thing on screen is this week, lifetime, sales and refunded. |
| AC10.2.1 | Views, likes, comments, follows, clicks and saves are shown account-wide; clicks are defined on screen. |
| AC10.3.1 | The waiting count links to the queue and matches its contents. |
| AC10.4.1 | One line per action, newest last. |
| AC10.4.2 | The most recent weekly analysis and any plan change waiting for approval are shown. |
| AC15.1.1 | One action produces a JSON file containing drafts, decisions, sales and refunds. |
| AC15.2.1 | The dashboard is usable within 3 seconds on a phone over mobile data. |
| AC15.3.1 | Every screen meets WCAG 2.1 AA: headings, landmarks, keyboard reachability, state as text. |
