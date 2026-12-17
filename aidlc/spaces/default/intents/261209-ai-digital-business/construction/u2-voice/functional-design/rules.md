# Rules — u2-voice

```yaml
rules:
  - id: BR1.1
    statement: Nothing is published while there is no connected account.
    category: authorization
    appliesTo: the publish handler, every kind of item
    trigger: the clock hands over an approved item
    logic: >
      IF the AccountLink is not in state connected THEN the item is held with
      "the Instagram connection isn't ready" and no platform call is made.
    violation: the item returns to the queue with that sentence; nothing is sent
    source: AC2.1.1

  - id: BR1.2
    statement: The connection state is one of three words, shown as text.
    category: calculation
    appliesTo: AccountLink, connection screen, every banner
    trigger: the connection screen loads, or a publish or read fails
    logic: >
      IF there is no AccountLink row, or its state is not_connected THEN not connected.
      ELSE IF the token is past tokenExpiresAt, or the platform answered 401 THEN
      needs re-authorisation.
      ELSE connected.
      The word is always accompanied by a sentence, never by colour alone.
    violation: an unknown state renders as needs re-authorisation, never as connected
    source: AC2.2.1, AC2.1.1

  - id: BR1.3
    statement: A connection that stops working says so, everywhere, in one banner.
    category: policy
    appliesTo: every screen this unit delivers
    trigger: the state becomes needs re-authorisation
    logic: >
      IF the state is needs re-authorisation THEN one banner names the problem in
      plain words and offers Re-authorise; the queue, activity and settings
      screens still load and still show their content.
    violation: the banner is missing while the state is needs re-authorisation
    source: AC2.2.2

  - id: BR2.1
    statement: What is sent is byte-identical to what u1 checked, and this unit never re-checks.
    category: constraint
    appliesTo: posts, replies, listings and links at publish time
    trigger: the handler is called with an attempt
    logic: >
      u1's startPublish already ran C11 (the guardrail check) on the approved body,
      began the attempt, consumed the schedule and re-checked before calling this
      handler. This unit therefore:
      The text this unit sends is the body stored on the item's `decisionId` — the
      owner-approved text — read back at call time. IF it differs from the `body` in
      the handed item THEN nothing is sent and the failure is non-retryable, because
      the text in flight is not the text that was approved.
      `hashtags` arrives as a separate C1 field and C11 never saw it, so this unit
      never appends it: IF the handed `hashtags` list is non-empty and its text is not
      already part of the approved body THEN nothing is sent and the item is held with
      "the hashtags weren't part of what you approved". The drafting unit writes
      hashtags into the body at draft time, so what is checked is what is sent.
    violation: nothing sent; the item is held with "the text changed after approval"
    source: AC12.3.1, C11

  - id: BR2.2
    statement: One attempt makes at most one platform call, and one answer is recorded once.
    category: constraint
    appliesTo: Publication, the publish handler
    trigger: the clock calls the handler, or a result is reported
    logic: >
      The handler receives {attemptId, item, at} — u1 already took the item and
      consumed the schedule (C1). This unit never takes, re-takes or re-consumes
      anything, and never publishes an item it was not handed.
      IF a Publication already exists for this attemptId THEN no platform call is
      made again.
      IF a result arrives twice for the same attemptId THEN the second changes nothing.
    violation: a second call for one attempt is refused; a duplicate report is absorbed
    source: C1, C2, AC7.1.2

  - id: BR2.3
    statement: A failed publish returns the item to the queue with one plain sentence; nothing is dropped.
    category: policy
    appliesTo: posts, replies, listings and links
    trigger: the platform answers with an error, or gives no answer at all
    logic: >
      IF the platform refuses with an error THEN the item returns to the queue,
      state failed, failureReason is one sentence naming what failed and what to
      do next.
      IF the call produced no answer (timeout, crash, dropped connection after the
      request) THEN the outcome is unknown, never retried blind, and the owner is
      asked "did it post?".
      IF the owner answers "it posted" THEN the Publication becomes posted with
      confirmedByOwner true and no platform id; a later "it didn't" returns it to
      failed.
      IF the app restarts with a pending Publication and u1's stranded sweep has
      already moved the item to unknown THEN the Publication is closed as unknown
      from that sweep, not left pending.
    violation: an item that leaves the queue without a recorded outcome is a defect
    source: AC7.1.1, AC7.1.2

  - id: BR2.4
    statement: Nothing is sent before its time, and a failed re-check is not a wrong post.
    category: constraint
    appliesTo: the publish handler
    trigger: every tick
    logic: >
      IF the schedule is consumed THEN the item is never handed out again for that
      schedule.
      IF the re-check, the connection, or the image link fails BEFORE the platform
      call THEN the item is held, not published and not marked failed.
    violation: a pre-call refusal is recorded as held with its reason
    source: C1 guarantee, ADR-10

  - id: BR2.5
    statement: An approved item reaches the platform within five minutes of its time, or says why not.
    category: policy
    appliesTo: every item with a set time
    trigger: the clock ticks
    logic: >
      IF an item's time has passed by less than one hour THEN the tick takes it.
      IF the platform call succeeds THEN the item is published and the time from
      schedule to post is recorded.
      IF the call fails THEN the failure is reported at once, never left hanging.
      The promise is "within five minutes", because the clock ticks every five.
    violation: an item still approved more than an hour past its time is recorded as missed
    source: AC7.1.3

  - id: BR2.6
    statement: This unit closes its own abandoned Publication rows; it does not wait for u1 to do it.
    category: constraint
    appliesTo: Publication rows still `pending`
    trigger: every `read` invocation, and every `publish` invocation
    logic: >
      u1's stranded sweep moves an attempt and its item to `unknown`, but it holds no
      Publication and cannot close one (u1 has no such table). So this unit reconciles:
      IF a Publication is still `pending` and its attempt is closed, or its queue item
      is terminal or `unknown` THEN the Publication is closed as `unknown` with the
      sentence u1 already recorded. This runs before any read work, so a crash mid-call
      always leaves a resolved row within one tick.
    violation: a `pending` row older than two hours is a defect, and the read pass reports it
    source: C2, AC7.1.2

  - id: BR3.1
    statement: The platform is read at run start, on demand, and on the cadence the owner chose.
    category: policy
    appliesTo: the read handler
    trigger: the clock ticks at the hour, a run starts, or the dashboard asks
    logic: >
      The cursor for comments is AccountLink.lastCommentReadAt; the cursor for a
      post's reach is its Publication's lastReachReadAt and reachReads.
      u1's clock calls the `read` handler once an hour (minute under 5), so that is
      the comment cadence: IF lastCommentReadAt is null or more than 55 minutes old
      THEN comments are read during that invocation, and the cursor moves afterwards.
      IF a post was published in the last 48 hours THEN its reach is read when
      reachReads is 0 or lastReachReadAt is more than 6 hours ago.
      ELSE it is read when lastReachReadAt is more than 24 hours ago.
      A read never happens because the software felt like it; only a tick, a run
      start, or a dashboard load triggers one, and at most one read runs per tick.
    violation: a read outside those triggers is a defect; a failed read changes nothing in the queue
    source: AC13.1.1

  - id: BR3.2
    statement: A reply appears under the comment it answers, and fails like a post.
    category: policy
    appliesTo: items of kind reply
    trigger: an approved reply is sent
    logic: >
      IF the item is a reply THEN the platform call names the comment
      (platformCommentId) and the reply is posted as a child of it.
      IF it fails THEN BR2.3 applies unchanged: back to the queue, one sentence.
    violation: a reply posted as a standalone post is a defect
    source: AC13.2.1

  - id: BR3.3
    statement: Every platform action is written to the chronicle against the item it acted on.
    category: policy
    appliesTo: publish, reply, comment read, reach read, connect, re-authorise, disconnect
    trigger: any platform call completes, succeeds or fails
    logic: >
      IF a platform call completes THEN exactly one ActivityEntry is written naming
      the item, the action, the outcome, and the time — never the token, never a
      URL carrying one.
    violation: an action with no entry is a defect; a duplicated entry for one action is a defect
    source: AC13.2.2

  - id: BR4.1
    statement: The unit never messages, follows, likes or comments on its own.
    category: constraint
    appliesTo: every platform call this unit can make
    trigger: any code path that touches the platform
    logic: >
      IF an operation is not one of publish post, publish reply, read comments,
      read reach, check token THEN it does not exist. There is no direct message,
      no follow, no like, no comment, and no control for any of them on any screen.
    violation: refused at the call site; the function is not provided at all
    source: AC13.3.1

  - id: BR4.2
    statement: A connection that is down holds the item indefinitely; it posts when the connection is back and the owner says go.
    category: policy
    appliesTo: items whose publish could not be attempted because the platform was unreachable
    trigger: the handler is called and the account is not reachable
    logic: >
      IF the failure is "unreachable" (not a refusal, not an unknown outcome) THEN
      the item goes to held with "waiting for the Instagram connection" — it is
      never marked missed, never silently dropped, and never retried on a timer.
      IF the connection returns THEN the card offers one action, "Post it now",
      which re-times it to the next tick through u1's reapprove; the approval
      itself still stands.
      IF more than 24 hours have passed THEN the same one action is still the way
      back, and the card also says how old the draft is, because a day-old post is
      the owner's judgement, not the software's.
      A failure that might have posted (unknown) is never re-timed this way; it is
      answered "did it post?" first.
    violation: an item retried on a timer, or posted after a reconnect with no owner action, is a defect
    source: Q2 answer C

  - id: BR5.1
    statement: An image is only sent when the platform can fetch it.
    category: validation
    appliesTo: posts, listings, replies with an image
    trigger: immediately before the platform call
    logic: >
      IF the item has an image THEN its public link must exist and answer 200 for an
      anonymous request before the call; otherwise the item is held with "the
      image isn't reachable".
      IF the item has no image THEN no image is sent and nothing is held.
    violation: held, nothing sent
    source: Q4 answer A, PF4

  - id: BR5.2
    statement: The token never leaves the server or reaches a log.
    category: authorization
    appliesTo: AccountLink, every route, every log line, every screen
    trigger: any read, write or render
    logic: >
      IF any surface would show, return or log the token THEN it shows the state
      and the account handle instead. Only the publish path decrypts it, in memory,
      for the duration of one call.
    violation: refused; the redacting logger replaces it with a fixed marker
    source: S7, S8, S15

  - id: BR5.3
    statement: A listing's caption is sent exactly as approved, buy link included.
    category: validation
    appliesTo: items of kind listing
    trigger: immediately before the platform call
    logic: >
      u1 records the buy link into the item when the listing is manufactured (C6d)
      and holds it if the link is not ready (C10). This unit therefore:
      IF a listing's caption does not contain its own buyUrl THEN nothing is sent
      and the item is held with "the caption doesn't carry the buy link".
      Otherwise the caption is sent unchanged — the link is never appended, moved
      or shortened here, because the checked text is the approved text.
    violation: held, nothing sent
    source: AC5.1.1 via C1, AC12.3.1
```

## Rules summary

| Rule | In one line |
|---|---|
| BR1.1 | No connection, no post. |
| BR1.2 | The state is one of three words, as text, never colour alone. |
| BR1.3 | A broken connection raises one banner; the screens still work. |
| BR2.1 | What is sent is exactly what was checked; this unit never re-checks. |
| BR2.2 | One attempt, one call, one recorded answer — the handler never takes work. |
| BR2.3 | A failure returns the item with one plain sentence, never drops it. |
| BR2.4 | Nothing before its time; a pre-call refusal holds, it does not fail. |
| BR2.5 | Within five minutes of its time, or the reason is reported. |
| BR2.6 | This unit closes its own abandoned Publication rows on the next tick. |
| BR3.1 | Reads happen on the hour, at a run start, or on a dashboard load — from stored cursors. |
| BR3.2 | A reply is posted under the comment it answers. |
| BR3.3 | Every platform action is written down against its item. |
| BR4.1 | No DMs, no follows, no likes, no comments of its own — the code does not offer them. |
| BR4.2 | A connection that is down holds the item; you post it when it is back. |
| BR5.1 | An image is only sent when a stranger's browser could fetch it. |
| BR5.2 | The token never leaves the server and never reaches a log. |
| BR5.3 | A listing goes out with the buy link in the caption it was approved with. |
