# Monitoring Design — u3-mind

The owner's three questions about the brain: **did it run, what did it decide, and is it stopped?**

## 1. Signals

| ID | Signal | Source | Threshold | Owner sees |
|---|---|---|---|---|
| M1 | the run happened | `run` row for today | none by 05:00 | one Activity line: the 04:00 run didn't start |
| M2 | what the run produced | run state + counts | every run | one line: "3 drafts, 1 reply" or "nothing today — here's why" |
| M3 | refused drafts | `run.refusedDrafts` | more than 0 | one line naming the area, never the text |
| M4 | the weekly read | `WeeklyAnalysis` for the week | Monday | the Weekly read screen, plus one Activity line |
| M5 | the stop-loss | the counter | 3 of 4 weeks | one line on the Weekly read: "one more week with no sale and this pauses" |
| M6 | paused | u1's pause state | any change | banner plus the pause summary |
| M7 | model spend | usage facts | 80% of the daily cap | one line in Settings: "today's AI spend is 80% of the cap" |
| M8 | model failures | `run.failed` | two in a row | one banner: "the AI hasn't been able to run for two days" |

## 2. Activity lines (owner-facing, plain words)

| Trigger | Line |
|---|---|
| run produced | "Today's run made 2 posts and 1 reply. Each one says why." |
| run produced nothing | "Today's run found nothing worth saying. The queue kept what it had." |
| run defect | "The AI produced more than it's allowed to. I kept the first ones and dropped the rest." |
| run failed | "Today's run couldn't finish: <one sentence>. Your queue is unchanged." |
| draft refused | "I dropped a draft about politics — that's outside what I'll write about." |
| missing source | "I dropped a claim about market size because I couldn't find a source I could open." |
| analysis ready | "This week's reading is ready. Sales first, then the weakest gate." |
| stop-loss warning | "Three weeks with no sale. One more and I'll pause and ask you what to do." |
| paused | "I've paused. Four weeks with no sale means this isn't working as it is." |
| resumed by owner | "You've restarted with a new niche. The counter is back to zero." |

## 3. What is logged, never shown

Run ids, token counts, latencies, provider error codes, the refusal area. The refused draft text, the prompt and the comment bodies are never logged (S36).

## 4. What does not exist, on purpose

- No email or push. In-app only, the owner's choice from u1.
- No "AI is thinking" spinner on the dashboard — the run is a scheduled event, not a live one.
- No per-token cost graph in v1; one number (today's spend vs the cap) is enough to catch a runaway.
