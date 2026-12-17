# Functional Specification — u3-mind

**Unit purpose:** decide what to say, say it in drafts, explain why, read the week honestly, and stop itself when it is not working.

**Stories this unit implements:** US4.1–US4.3 (the run), US5.1–US5.3 (the drafts), US8.1–US8.2 (listing and affiliate proposals), US12.1–US12.2 (refusals and sources), US14.1–US14.4 (the weekly read and the stop-loss).

**What it does not do:** publish (u2), make products (u4), draw the dashboard (u5). It drafts into u1's queue and reports into u1's chronicle.

---

## 1. Handlers it registers

| Handler | When | What it does |
|---|---|---|
| `run` | 04:00 daily, or the owner's "Run now" | one run: angle, drafts, records (§2) |
| `missed_run` | the clock finds no run by 05:00 | records a `Run` row with state `missed` and one sentence for the Weekly read; the activity line itself is u1's, which already writes it |

## 2. Workflow — one run

1. **Refuse early if paused.** If `StopLossState.paused`, record that the run did not start and stop. Nothing is drafted (§5).
2. **Refuse early on budget.** Ask u1's `usageSummary()`. If today's tokens plus an estimate exceed the daily cap, or lifetime spend would pass ₹500, write one sentence and stop (BR6.1).
3. **Read the facts.** `factsSince(lastRunAt)` through C3: last week's reach, clicks, sales, the new comments, and the current playbook.
4. **Pick one angle.** Choose the single thing worth saying today. Its basis is either a playbook entry (with its evidence) or "testing something new" with a stated hypothesis. One run, one angle — a scattergun run cannot be judged.
5. **Draft.** Ask the model for drafts under the angle. Each draft carries: text, hashtags, image brief, its reason, and for a reply the comment it answers. For every post draft, **render the image from its brief** with a code-drawn template and store it under an unguessable name in the public bucket — `imageRef` must exist before the item is queued, because u1 refuses a post without one (C17, BR2.1).
6. **Check every draft before it is queued** (the draft moment of the guardrails, C11):
   - prohibited area → refuse, one line, count it (BR3.1);
   - a factual claim with no valid source → drop the draft, name the claim (BR3.2);
   - missing caption, hashtags, image brief → drop (BR2.1);
   - missing reason → drop (BR2.2);
   - a reply without its comment → drop (BR2.3);
   - a listing without format and buyer-benefit, or an affiliate without its payer → drop (BR2.4).
7. **Trim to the limits.** 3 posts, 5 replies, 1 listing. Anything beyond is dropped and the run is a defect (BR1.1).
8. **Queue what survived** through C4, one item at a time. Each item carries its reason, its basis and its claims.
9. **Record the run.** State `produced` / `nothing` / `defect`, its counts, its tokens, and one sentence for the owner. Write exactly one activity line.
10. **Meter every call** through C22 as it happens, not at the end (BR6.2).

### 2.4 The missed run

Once a day, if no run started by 05:00, write one activity line ("the 04:00 run didn't start — nothing new today") and one missed entry. Never a second one the same day, never a catch-up run unless the owner asks.

## 3. Workflow — the weekly read (Monday)

1. Read the week's facts: sales, revenue, clicks, visits, reach, per post.
2. **Sales first.** The first three lines of the analysis are sales, revenue, and the change from last week.
3. **Compute the funnel** per gate: impressions → engagement → clicks → visits → sales, each as a rate against the stage before it.
4. **Name exactly one weakest gate** — the one furthest below its own best previous week — with three numbers beside it: this week, the stage before, the best week (BR4.1).
5. **Measure last week's change**, if one was applied: improved, flat, or worse on its own target gate. Worse is reported as a failure with a revert proposed (BR4.3).
6. **Propose at most one change**: three options with evidence, one chosen, one measurable expectation. It enters the queue as a `plan_change` item (BR4.2).
7. **Update the stop-loss**: a sale this week resets the counter, no sale increments it (§4).
8. Write the analysis, one activity line, and — if the stop-loss fired — the pause summary for the Weekly read screen.

## 4. The stop-loss

```mermaid
stateDiagram-v2
    [*] --> running: normal
    running --> running: a week with a sale resets the counter
    running --> running: a week with no sale increments it
    running --> paused: the counter reaches four
    paused --> running: the owner resumes
    running --> paused: the owner pauses by hand
```

| Rule | Behaviour |
|---|---|
| the pause | **u1's** single pause (`WorkspaceSettings.paused`, written only through C18). This unit has no pause column of its own. |
| counter | increments on a week with no delivered sale, resets on any delivered non-refunded sale; counts each week once |
| at four | call C18 `pause(reason)`, record `firedAt`, write one plain summary, and no run starts again |
| while paused | nothing drafts, publishes, manufactures or reads; expiry, missed-run recording and the heartbeat still run — u1 already enforces this in its tick (BR5.2) |
| resume | owner only, from the Weekly read screen; u1's `resume` refuses anything without an owner session, and this unit never holds one |
| what the AI may do | call `pause()`, never `resume()` — the function is not in its reach |

**The two choices on the pause screen are the way back**, and each has one meaning:

- **Change the niche** → the owner types a new niche; the app saves it through u1's `setNiche` and then calls `resume()`, because a new niche is a new attempt with the same money. The zero-sale counter resets.
- **Stop** → the app records the owner's one-line reason and leaves the pause in place. Nothing is deleted; the history stays readable, and the same two choices remain the way back if they return.

There is no third option and no hidden resume: both paths out are owner actions on this screen.

## 5. Adding the draft-time facts u2 needs

This unit is where the publish path's constraints are satisfied at the source:

- **Canonical listing text.** A listing's caption is part of the body the owner approves, because u2 publishes only the approved text and holds anything else.
- **Complete drafts.** Caption, hashtags and image brief are present before the item exists, so u2 never has to invent them.
- **Comment reference.** A reply carries its `platformCommentId` from the comment it answers.

## 6. Screen — the Weekly read

One screen, embedded by u5 rather than rebuilt.

| Element | Content |
|---|---|
| Sales first | three lines: sales, money, and the change from last week |
| The bottleneck | one named gate, its three numbers, and one sentence saying what that means |
| Per-post reach | a short table: the post, its views, and its clicks |
| The change proposed | what, why, what would count as success |
| Last change measured | improved, flat or worse — with a revert offered when worse |
| The pause summary | only when paused: what was tried, what was spent, what got attention, then exactly two choices — **change the niche** or **stop** |
| Actions | the owner's two choices while paused; "Run now" is u5's button, not this unit's |

Every element is text-first; nothing depends on colour. The screen passes the same WCAG 2.1 AA scan as the rest.

## 7. Error handling

| Situation | Behaviour |
|---|---|
| the model returns nonsense or an empty answer | the run ends `nothing` with one sentence, never `failed`; no draft is queued |
| the model call fails | the run ends `failed` with one sentence and one activity line; the queue keeps what it had |
| a draft fails a check | dropped and counted; the run carries on with the next draft |
| the budget is hit mid-run | the run stops, keeps the drafts already queued, records why |
| a plan change is edited | it returns to `proposed` and needs approval again |
| four zero-sale weeks | paused, summary written, and no further runs |
| the owner resumes | counter resets, normal running resumes on the next tick |

## 8. Traceability

Each acceptance criterion this unit answers appears in `traceability.json` with the rule that covers it. Nothing here is satisfied by a document alone: every draft path and every refusal path is a rule with a test behind it.
