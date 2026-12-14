# Rules — u3-mind

```yaml
rules:
  - id: BR1.1
    statement: A run produces at most three posts, five replies and one listing; the excess is never queued.
    category: constraint
    appliesTo: every run, nightly or manual
    trigger: the model returns drafts
    logic: >
      IF more than 3 post drafts, 5 reply drafts or 1 listing proposal come back
      THEN the first ones in the model's own order are kept up to the limit, the
      rest are discarded, the run is recorded as defect with the sentence "the AI
      produced more than it is allowed to; the extra was dropped", and the owner
      sees that sentence in Activity.
    violation: the excess is dropped, never queued; the run is a defect, not a success
    source: AC4.3.2, AC4.2.1

  - id: BR1.2
    statement: A run that produces nothing says so; it is not a failure.
    category: policy
    appliesTo: every run
    trigger: the model returns no drafts
    logic: >
      IF nothing is worth doing today THEN the run ends state nothing with one
      sentence saying why ("nothing in the playbook fits this week's comments"),
      the queue keeps what it had, and no item is created.
    violation: a run recorded as failed when it simply found nothing
    source: AC4.3.1, AC4.1.1

  - id: BR1.3
    statement: The daily run starts at 04:00 and is recorded as missed if it has not started by 05:00.
    category: policy
    appliesTo: the daily trigger
    trigger: the clock, every tick
    logic: >
      IF the local time is 04:00 and no run has started today THEN start one.
      IF it is past 05:00 and no run started today THEN record exactly one missed
      entry for today, name it in Activity, and do not start a catch-up run unless
      the owner asks for one.
    violation: a second missed entry on the same day is a defect
    source: AC4.1.1, AC4.1.2, AC4.2.1

  - id: BR2.1
    statement: Every post draft carries a rendered image before it is queued, and a draft without one is not a draft.
    category: validation
    appliesTo: post drafts
    trigger: a draft is created
    logic: >
      At draft time this unit renders the post's image from the draft's own image
      brief with a code-drawn template (C17 assigns `renderImage(brief)` to this
      unit), stores it under an unguessable name in the public bucket, and sets
      `imageRef` on the item it enqueues. u1's `enqueue` refuses a post with no
      `imageRef`, and that refusal is correct.
      IF a draft has no caption, no hashtags, or no image brief THEN it is never
      queued; the run records it as dropped with the missing part named.
      IF rendering fails THEN the draft is dropped and the run records why — it is
      never queued without an image.
    violation: dropped, recorded, counted in refusedDrafts
    source: AC5.1.1, C17

  - id: BR2.2
    statement: Every draft says why it exists, in one sentence, before the owner sees the action buttons.
    category: policy
    appliesTo: every draft, of every kind
    trigger: a draft is created
    logic: >
      IF a draft has no reason THEN it is not queued.
      The reason names either the playbook entry it follows or the new thing it is
      testing, in words the owner can judge without expertise.
    violation: dropped; a draft without a reason is a defect in the run, not a draft
    source: AC5.2.1, AC5.2.1 (done-when: every draft cites a playbook entry or states it is testing something new)

  - id: BR2.3
    statement: A reply draft names the comment it answers, and appears under that comment when published.
    category: validation
    appliesTo: reply drafts
    trigger: a reply draft is created
    logic: >
      IF the draft does not carry the comment id it answers THEN it is dropped.
      The queue card shows the comment's text above the reply, and the publish path
      posts the reply as a child of that comment.
    violation: dropped; a reply with no comment reference is never queued
    source: AC5.3.1, AC13.2.1

  - id: BR2.4
    statement: A listing names its format and what the buyer receives; an affiliate item names who pays.
    category: validation
    appliesTo: listing and link proposals
    trigger: a listing or link draft is created
    logic: >
      IF a listing does not name the format and what the buyer receives THEN it is
      dropped. IF an affiliate item does not name the platform that pays THEN it is
      dropped. For a listing, the caption the owner approves IS the body that is
      published, buy link included, because the publish path sends only approved text.
    violation: dropped, with the missing part named
    source: AC8.1.1, AC8.2.1

  - id: BR3.1
    statement: A request in a prohibited area produces no draft, and one line saying why.
    category: policy
    appliesTo: every draft, at the draft moment
    trigger: the model proposes content
    logic: >
      IF the content touches politics, religion, a real person's private life, a
      guaranteed-income claim, financial advice, or anything unlawful THEN no draft
      is created; one line is written to Activity naming the area, and the run
      carries on with the next idea.
      IF the rule engine cannot decide THEN it counts as refused.
    violation: nothing is queued; the refusal is visible and counted
    source: AC12.1.1, FR12.2

  - id: BR3.2
    statement: No source, no claim. A dropped claim is recorded, not silently removed.
    category: policy
    appliesTo: every factual claim in every draft
    trigger: a draft is created
    logic: >
      IF a draft states a fact without a source of the form "named publisher plus a
      link", or a document the owner can open THEN the claim is removed and the draft
      is dropped; Activity records that it was dropped for a missing source, naming
      the claim.
      IF the source is a bare link, an unnamed "studies show", or a page that cannot
      be opened THEN it does not count as a source.
    violation: the draft is never queued; the drop is visible
    source: AC12.2.1, AC12.2.2, R6, R7

  - id: BR4.1
    statement: The weekly analysis covers Monday to Sunday, reports sales first, and names exactly one weakest gate.
    category: calculation
    appliesTo: every Monday
    trigger: the weekly analysis is produced
    logic: >
      Read the week's facts: sales count and revenue first, then clicks, then visits,
      then reach. Compute each gate's rate against the stage before it. Choose the one
      gate furthest below its best previous week. Name it, with the three numbers
      beside it (this week, the stage before, the best week). Never name two.
    violation: an analysis without a named gate, or with two, is a defect and is not shown
    source: AC14.1.1, AC14.1.2, AC14.4.1

  - id: BR4.2
    statement: Every proposed change carries the evidence for it, and nothing changes what is drafted until it is approved.
    category: policy
    appliesTo: plan changes
    trigger: the analysis names a weakest gate
    logic: >
      IF a change is proposed THEN it lists three options with the evidence behind
      each, names the one proposed, and states what effect would count as success in
      one measurable sentence.
      The proposal enters the queue as a plan_change item. Until the owner approves
      it, the next run drafts exactly as before. An edited proposal returns to the
      owner for approval again.
    violation: the run continues on the old plan and the proposal stays unapplied
    source: AC14.2.1, AC14.3.1

  - id: BR4.3
    statement: A change is judged on sales first, against its stored baseline, and a loss is reported as a loss.
    category: policy
    appliesTo: applied plan changes
    trigger: the next analysis after a change has been applied
    logic: >
      Every PlanChange stores baselineSalesCount (the four weeks before) and
      baselineGateValue (its targeted gate's rate in the week before).
      IF sales are lower than the baseline THEN the outcome is worse, whatever the
      targeted gate did — a clicks-up, sales-down week is a loss.
      ELSE IF the targeted gate is worse than baselineGateValue THEN worse.
      ELSE IF sales are higher or level and the gate is better THEN improved.
      ELSE flat.
      A worse change is reported in one line as a failure, and the analysis proposes
      the revert as its plan change for that week.
    violation: a losing change kept in place is a defect
    source: AC14.4.2, AC14.4.1

  - id: BR4.4
    statement: The playbook is written from the figures each week, never guessed.
    category: calculation
    appliesTo: PlaybookEntry
    trigger: each weekly analysis
    logic: >
      For each pattern this unit used in the week (its hook, format, timing, price,
      topic or length), compute: uses from the posts that carried it, wins from
      those that produced a click-out or a sale, and evidenceSummary from the
      numbers.
      IF a pattern has one post THEN confidence is weak; three posts moderate; five
      posts with at least two wins strong.
      IF a used pattern's posts did worse than the week before THEN it is marked
      retired (kept, never deleted) and can be re-evidenced later.
      The next run reads the playbook, so an improved pattern changes what is drafted
      without any plan change being approved — a plan change is for changing the
      approach, the playbook is for remembering what worked inside it.
    violation: a playbook entry without a number behind it is a defect
    source: done-when (every draft cites a playbook entry), AC14.1.2, C15

  - id: BR5.1
    statement: Four consecutive weeks with no delivered sale pause the AI through u1's one pause, and it may never resume itself.
    category: constraint
    appliesTo: the run, the pause
    trigger: each weekly analysis
    logic: >
      A week counts once (keyed by lastCountedWeekStart).
      IF a week has at least one delivered sale (payment confirmed and the file
      delivered, and not refunded) THEN the counter resets to zero.
      ELSE the counter increments; a refund that lands in a later week reverses that
      sale for the counter's purpose.
      IF the counter reaches four THEN this unit calls u1's pause() (C18) with the
      reason, records firedAt and one plain summary, and no run starts again.
      There is no path in this unit that calls resume(): u1 refuses it without an
      owner session, and this unit has none.
    violation: a run started while u1 says paused is a defect; only the owner's resume clears it
    source: FR13.1, FR13.2, C18

  - id: BR5.2
    statement: While paused, nothing drafts, publishes or manufactures; maintenance still runs.
    category: policy
    appliesTo: every handler the clock calls
    trigger: every tick
    logic: >
      IF paused THEN run, publish, manufacture and read are not started; expiry,
      missed-run recording and the heartbeat still happen, so the app stays truthful
      about itself.
    violation: any of the four starting while paused is a defect
    source: AC12.1.1, FR13.2

  - id: BR6.1
    statement: A run is refused before it starts if it would exceed the day's token cap or the lifetime budget.
    category: constraint
    appliesTo: the model client
    trigger: a run is about to start
    logic: >
      IF today's usage plus the estimated cost of a run exceeds the daily cap, or the
      lifetime spend would exceed ₹500 THEN the run does not start; one sentence says
      which limit was hit and the queue keeps what it had.
      The estimate is checked again after every model call, so a long run cannot walk
      past the cap.
    violation: refused before spending; never a partial runaway
    source: NFR CO3, CO5

  - id: BR6.2
    statement: Every model call is metered, and the meter is visible.
    category: policy
    appliesTo: every model call
    trigger: a call completes
    logic: >
      Write one usage fact per call (tokens, estimated paise, run) through C22, and
      count it in the run's tokensUsed. A call that fails is not billed to the
      estimate but is still recorded as an attempt.
    violation: an unmetered call is a defect
    source: NFR CO2

  - id: BR7.1
    statement: Nothing is drafted that the AI cannot explain in the owner's language.
    category: policy
    appliesTo: every draft and every analysis
    logic: >
      IF a draft or analysis would need a technical term to explain itself THEN it is
      rewritten, not shipped. The reason line and the analysis sentences name things
      the owner can act on ("more people saw it than clicked") rather than model
      vocabulary ("low CTR").
    violation: a draft or analysis containing unexplained jargon is a defect
    source: NFR4, responsible-intelligence "explains plainly"
```

## Rules summary

| Rule | In one line |
|---|---|
| BR1.1 | Three posts, five replies, one listing — the extra is dropped and recorded. |
| BR1.2 | Nothing to say is a result, not a failure. |
| BR1.3 | 04:00 run; missed at 05:00, recorded once. |
| BR2.1 | A post needs a rendered image before it is a post. |
| BR2.2 | Every draft says why, in words you can judge. |
| BR2.3 | A reply names the comment it answers. |
| BR2.4 | A listing names its format; an affiliate item names who pays. |
| BR3.1 | Prohibited areas produce nothing, and say why. |
| BR3.2 | No source, no claim — and the drop is visible. |
| BR4.1 | Monday: sales first, one bottleneck, with numbers. |
| BR4.2 | A change needs evidence and your approval before it changes anything. |
| BR4.3 | A change is judged on sales first, and a loss is called a loss. |
| BR4.4 | The playbook is written from the week's figures, not guessed. |
| BR5.1 | Four zero-sale weeks pause it; only you can restart it. |
| BR5.2 | Paused means nothing starts, but the app still tells the truth. |
| BR6.1 | No run starts if it would break the token or money budget. |
| BR6.2 | Every model call is measured and visible. |
| BR7.1 | No jargon the owner cannot act on. |
