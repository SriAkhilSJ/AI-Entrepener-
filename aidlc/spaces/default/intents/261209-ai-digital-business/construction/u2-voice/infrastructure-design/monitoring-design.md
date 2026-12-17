# Monitoring Design — u2-voice

What is watched, and what the owner sees without reading a platform log. The rule from u1 holds: every signal that matters reaches a banner, a card, or the activity list.

## 1. The three questions the owner actually asks

| Question | Answered by | Where |
|---|---|---|
| Is Instagram connected? | the three-word state + the banner | every screen, always |
| Did my post go out? | the item's state and the activity line for that item | the queue card and Activity |
| Why is nothing publishing? | one of five named sentences (below) | banner |

## 2. Signals

| ID | Signal | Source | Threshold | What the owner sees |
|---|---|---|---|---|
| M1 | connection state | `AccountLink.state` + newest `ConnectionCheck` | any transition | banner naming the state and the action |
| M2 | publish failures, consecutive | `Publication.state = failed` | 3 in a row | "Instagram refused the last three posts. The reason is on each card." |
| M3 | unknown outcomes waiting for an answer | `Publication.state = unknown` whose item still needs an answer | any | the card's "Did it post?" is highlighted in a count badge |
| M4 | nothing published while items are due | items approved and passed their time, no successful call for 6 hours | 6 h | one banner (HB3) |
| M5 | read failures | `ConnectionCheck.outcome = unreachable` on a read | 3 in a row | a quieter line on the connection screen, not a banner: the queue still works |
| M6 | stuck publications | `Publication.state = pending` older than 2 h | 2 h | should never happen (BR2.6); if it does, one activity line says "a publish record needed closing" |
| M7 | token expiry approaching | `AccountLink.tokenExpiresAt` | 7 days out | one line on the connection screen: "Refresh this before <date>." |

## 3. What is logged (and what is never logged)

| Event | Fields | Never |
|---|---|---|
| `platform.publish.ok` | queueItemId, attemptId, kind, durationMs, platformPostId | token, caption text |
| `platform.publish.failed` | queueItemId, attemptId, kind, code, plain sentence, durationMs | token, response body verbatim |
| `platform.read.ok` | commentsRead, postsRead, durationMs | comment text |
| `platform.read.failed` | code, plain sentence | token |
| `platform.connection.changed` | from, to, outcome | token, token fragment |
| `platform.token.verify.failed` | the platform's sentence, trimmed | the pasted token, in any form |

Every line goes through u1's redacting logger (S7). A test plants a token-shaped string in a response body and asserts it never appears in the output.

## 4. Activity lines (owner-facing)

| Trigger | One line, in plain words |
|---|---|
| post published | "Posted '<first 40 chars>' to Instagram at 18:02. It took 41 seconds." |
| post refused | "Instagram refused '<first 40 chars>': <platform reason>. It's back in your queue." |
| reply published | "Replied to <author> on '<post>'. It's under their comment now." |
| connection lost | "Instagram needs you to reconnect. Nothing will post until you do." |
| connection restored | "Instagram is connected again as <handle>." |
| unknown outcome | "I couldn't tell whether '<first 40 chars>' posted. Check Instagram, then answer on the card." |
| held for connection | "'<first 40 chars>' is waiting for the connection. I'll keep it until you're back." |

## 5. Alerts that do not exist, on purpose

- **No email, no SMS, no push.** The owner chose in-app banners (u1's notification decision). Adding a channel would add a service and a bill.
- **No platform-level alerting.** The free tiers do not offer it, and the app's own banner is the truth the owner needs.
- **No "everything is fine" signal.** Silence with a working queue is the normal state; a green tick somewhere would be noise.

## 6. Retention

Every log line and every activity line is kept under u1's rules (nothing pruned). The token is the only thing this unit destroys, and it destroys it on disconnect by design.
