# Functional Specification — u2-voice

**Unit purpose:** put an approved item on Instagram at its time, read what Instagram says back, and hold the connection honestly. It is the only part of the software that talks to the platform.

**Stories this unit implements:** US2.1, US2.2, US7.1, US12.3 (the pre-publish invocation only — the rules themselves are u1's), US13.1, US13.2, US13.3.

**What it does not do:** it does not decide what to publish (u3), make products (u4), or show the dashboard (u5). It never writes a reply on its own initiative; a reply is a queue item like any other.

---

## 1. Registration with u1's clock

At app start, this unit registers two handlers with u1's Conductor:

| Handler | When the clock calls it | What it does |
|---|---|---|
| `publish` | u1 has already checked readiness, run C11, begun the attempt and consumed the schedule | calls the platform for the `{attemptId, item}` it is handed, and reports the outcome (§2) |
| `read` | run start, dashboard load, and the cadence in BR3.1 | fetches new comments and reach (§5) |

It registers **no** `run`, `manufacture`, or `missed_run` handler: those belong to u3, u4 and u1.

## 2. Workflow — publishing one approved item

u1's clock does the queue work first, in this order, and only then calls this unit:

1. readiness (image present, buy link present, comment reference present, link present — the connection is **not** checked here)
2. the guardrail check (C11) on the approved body
3. `beginAttempt` — the attempt exists, so a crash is attributable
4. C1 `takeApproved` — the schedule is consumed, the item moves to `publishing`
5. the pre-call re-check
6. **this unit's `publish` handler is called** with `{attemptId, item, at}`

The connection is checked by this unit (BR1.1), not by u1 — the handler can be called while disconnected, and must hold the item rather than send it.

So this unit receives work; it never takes it. It cannot call `takeApproved`, cannot begin an attempt, and cannot consume a schedule. What it owns is the platform call and the truthful report:

1. **Body check.** The text about to be sent must equal `item.body` (for a listing, `item.listing.caption`) character for character (BR2.1), and a listing's caption must already contain its `buyUrl` (BR5.3). A difference means the text changed after the check: send nothing, report a non-retryable failure, and the item lands in `held` with "the text changed after approval".
2. **Image check.** If the item carries an image, fetch its public link anonymously and require `200` (BR5.1). Otherwise report a non-retryable failure, "the image isn't reachable" → `held`.
3. **Idempotence.** If a Publication already exists for this `attemptId`, make no call; report the stored outcome unchanged (BR2.2).
4. **Write the Publication row** `pending` before the call.
5. **One platform call**, by kind:
   - post → media container, then publish
   - reply → reply naming `platformCommentId`
   - listing → post with the approved caption, which already carries the buy link
   - link → post with the link in the caption, marked as a link item
6. **Report through C2**, exactly one of a platform id or a failure. Reaching the account is checked here: if the platform is unreachable, report the non-retryable `unreachable` failure, which u1 maps to `held` (BR4.2).
7. **Write the chronicle entry** naming the item, the action, the outcome and the time (BR3.3).

### Outcomes

| Outcome | What is reported to u1 | Item state | Publication | Owner sees |
|---|---|---|---|---|
| success | platform id | `published` | `posted` | a "posted" line in Activity |
| platform refused | non-retryable failure + one sentence | `held` | `failed` | the card with the sentence and "Post it now" / Edit |
| body or image failed the pre-call checks | non-retryable failure | `held` | `failed` | the card naming what changed |
| platform unreachable | non-retryable `unreachable` failure | `held` | `failed` | "waiting for the Instagram connection", and "Post it now" once it is back |
| no answer at all (crash, timeout after the request) | nothing — u1 records the unknown | `unknown` | `pending` → `unknown` by the sweep | "Did it post?" with Yes / No |

An **unknown** outcome is never retried and never re-timed (BR2.3): a second post is worse than a question the owner answers in one tap. Nothing in this unit ever produces `reschedule_required` — that state belongs to u1's retryable path, which this unit does not use.

### Publication lifecycle

A `pending` row is always resolvable, and this unit's own read pass is the writer of last resort (BR2.6): the platform's answer resolves it, or the sweep-completed attempt lets this unit close it as `unknown` on the next tick, or the owner answers "did it post?" — which moves it to `posted` (confirmed, no platform id) or back to `failed`. u1 holds no Publication table, so nothing outside this unit can close one.

## 3. Publication state machine

```mermaid
stateDiagram-v2
    [*] --> pending: row written before the call
    pending --> posted: platform answered with an id
    pending --> failed: refused, unreachable, or a pre-call check failed
    pending --> unknown: the attempt closed with no answer (BR2.6)
    unknown --> posted: owner said "it posted" (no platform id)
    unknown --> failed: owner said "it didn't post"
    posted --> [*]
    failed --> [*]
```

`posted` is terminal and a second report for the same `attemptId` changes nothing (BR2.2). An owner-confirmed `posted` row carries `confirmedByOwner = true`, no `platformPostId` and no `failureReason` — and for that reason its reach is never read, because there is no platform id to read it for.

## 4. AccountLink state machine

Three words, and no fourth (BR1.2): the screens and every banner use exactly these.

```mermaid
stateDiagram-v2
    [*] --> not_connected: nothing stored
    not_connected --> connected: owner pastes a token, it verifies
    connected --> needs_reauthorisation: expired, or a 401 from the platform
    needs_reauthorisation --> connected: owner pastes a fresh token
    connected --> not_connected: owner disconnects
    needs_reauthorisation --> not_connected: owner disconnects or replaces the account
```

Every transition writes a `ConnectionCheck` and one chronicle entry. None of them touches the queue: items stay approved or held exactly as they were.

Disconnect destroys the token and the expiry, so `not_connected` and `connected` cannot both claim a token.

## 5. Workflow — reading comments and reach

1. The clock calls `read`, or the dashboard asks for a refresh.
2. If the connection is not `connected`, return "not connected" and write nothing. A failed read never changes a queue item.
3. **Comments:** fetch comments newer than `AccountLink.lastCommentReadAt` (all of them on the first read). For each new comment, write one fact through C21 with the platform's comment id as `eventId`, so a replay is ignored. Then move the cursor to the newest comment's timestamp. New comments appear in Activity; drafting a reply for them is u3's job.
4. **Reach:** for each published post whose `reachReads` is 0 or whose `lastReachReadAt` is more than 6 hours ago (within 48 hours of publication), or more than 24 hours ago (after that), fetch its figures and write one `reach_snapshot` fact with `eventId = hash(postRef, capturedAt)`. Then set `lastReachReadAt` and increment `reachReads`.
5. A post confirmed by the owner with no platform id has nothing to read; it is skipped, not guessed at.
6. If the platform answers `429`, treat it as a retryable failure, leave the cursors untouched, and try again on the next tick — never as "no comments".

## 6. Workflow — connecting, re-authorising, disconnecting

| Action | What happens |
|---|---|
| **Connect** | the owner pastes a token; the unit verifies it with one read call, encrypts it, writes the `AccountLink`, and records the account handle. A token that fails verification is refused with the platform's reason and is not stored. |
| **Re-authorise** | same as Connect, replacing the token on the existing row; the state returns to `connected` on success |
| **Disconnect** | the token and its expiry are destroyed, the state becomes `not_connected`, and the chronicle records it. The queue and history are untouched. |

The token is never displayed after it is saved, never returned by an API, and never logged (BR5.2).

## 7. Screen behaviour — the connection screen

| Element | Content |
|---|---|
| State | one of `Connected`, `Not connected`, `Needs re-authorisation`, as text |
| Account | the handle, when known |
| Token expiry | the date, plus "refresh before this date" in plain words |
| Actions | Connect / Re-authorise (paste a token), Disconnect — with a confirmation for Disconnect |
| Explanation | one sentence per state saying what it means for publishing |

The screen never shows a token, a token fragment, or a URL carrying one.

## 8. Error handling

| Situation | Behaviour |
|---|---|
| any platform error | one plain sentence; the item is held with it; never silently dropped |
| the token is rejected (401) | state becomes `needs_reauthorisation`, banner raised, item held, chronicle written |
| the platform rate-limits (429) | retryable at the read path (cursors untouched); at the publish path it is a non-retryable failure, held, because the post was not made |
| image link unreachable | held with "the image isn't reachable", nothing sent |
| app restarts mid-call | the Publication row exists as `pending`; u1's stranded-attempt sweep moves the item to `unknown` and closes the Publication with it, then asks the owner |
| the body differs from the approved body | held with "the text changed after approval"; nothing sent |
| a listing whose caption lacks its buy link | held with "the caption doesn't carry the buy link"; nothing sent |
| the owner confirms "it posted" for an unknown attempt | Publication becomes `posted` with `confirmedByOwner`; reach is skipped for it |
| the database is unreachable | the clock fails before this unit is called (`DB_UNAVAILABLE`); no platform call is made |

## 9. Acceptance (this unit's share)

| ID | Criterion |
|---|---|
| AC2.1.1 | With no connection, every screen says to connect and nothing can be published. |
| AC2.2.1 | The state reads connected, not connected, or needs re-authorisation, as text. |
| AC2.2.2 | When the connection expires, one banner names the problem and offers re-authorisation. |
| AC7.1.1 | On failure the item returns to the queue with the error in plain words. |
| AC7.1.2 | An approved item that fails is never silently dropped. |
| AC7.1.3 | An approved item reaches the platform within five minutes of its time, or the failure is reported. |
| AC12.3.1 | Every item is re-checked immediately before publishing; a failing item is held with a plain reason. |
| AC13.1.1 | Reads happen at the start of each run and when the dashboard loads. |
| AC13.2.1 | An approved reply appears under the comment it answers, with the same failure handling as a post. |
| AC13.2.2 | Each platform action is logged against the specific item it acted on. |
| AC13.3.1 | No direct message, follow or like is performed in version one. |

## 10. Entity relationships (derived from `entities.md`)

```mermaid
erDiagram
    ACCOUNTLINK ||--o{ PUBLICATION : "publishes through"
    ACCOUNTLINK ||--o{ CONNECTIONCHECK : "is checked by"
    ACCOUNTLINK {
        string accountLinkId
        string accountRef
        string state
        timestamp tokenExpiresAt
    }
    PUBLICATION {
        string publicationId
        string queueItemId
        string attemptId
        string kind
        string platformPostId
        string state
    }
    CONNECTIONCHECK {
        string connectionCheckId
        string outcome
        timestamp checkedAt
    }
```
