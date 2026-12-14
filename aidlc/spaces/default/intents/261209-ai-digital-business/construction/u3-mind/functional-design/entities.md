# Entities — u3-mind

## Sources

- `inception/units-generation/unit-of-work.md` — u3-mind's definition and done-when (14 stories).
- `inception/requirements-analysis/requirements.md` — FR4, FR5, FR8, FR12, FR13, FR14.
- `inception/domain-design/components.md` — the FounderMind component and its entities.
- `inception/contract-design/contract-summary.md` — C3 (facts in), C4 (drafts into the queue), C8 (money summary), C22 (usage facts).
- `../u2-voice/functional-design/functional-spec.md` — the publish-side constraint that a listing's caption must be the approved body.

```yaml
entities:
  - name: Run
    description: >
      One attempt by the AI to find something worth doing: the angle it chose,
      what it produced, what it spent, and why.
    owner: FounderMind
    attributes:
      - name: runId
        type: identifier
        required: true
        unique: true
      - name: trigger
        type: enum
        required: true
        values: [daily, manual, catch_up]
      - name: startedAt
        type: timestamp
        required: true
      - name: finishedAt
        type: timestamp
        required: false
      - name: state
        type: enum
        required: true
        values: [running, produced, nothing, defect, failed, missed]
        default: running
      - name: angle
        type: text
        required: false
        description: the one thing this run chose to say, in a sentence
      - name: angleBasis
        type: text
        required: false
        description: the playbook entry id, or "testing something new" with the hypothesis
      - name: tokensUsed
        type: integer
        required: true
        default: 0
      - name: postDrafts
        type: integer
        required: true
        default: 0
      - name: replyDrafts
        type: integer
        required: true
        default: 0
      - name: listingDrafts
        type: integer
        required: true
        default: 0
      - name: refusedDrafts
        type: integer
        required: true
        default: 0
      - name: note
        type: text
        required: false
        description: one plain sentence for the owner when state is nothing, defect or failed
    constraints:
      - postDrafts <= 3, replyDrafts <= 5, listingDrafts <= 1; an excess is dropped, never queued, and sets state defect
      - a run that answers with nothing is state nothing, never failed
      - state produced requires at least one draft
    relationships:
      - to: PlaybookEntry
        cardinality: many-to-one
        direction: Run cites at most one PlaybookEntry as its basis

  - name: PlaybookEntry
    description: >
      A pattern the AI believes works, with the evidence that made it believe it.
      The reason a draft can say "this worked before" instead of guessing.
    owner: FounderMind
    attributes:
      - name: playbookEntryId
        type: identifier
        required: true
        unique: true
      - name: pattern
        type: text
        required: true
        description: the pattern in one sentence, e.g. "a price in the first line lifts clicks"
      - name: kind
        type: enum
        required: true
        values: [hook, format, timing, price, topic, length]
      - name: evidencePostRefs
        type: list
        required: true
        description: the posts whose figures support it
      - name: evidenceSummary
        type: text
        required: true
        description: the numbers, in one line, that a person could check
      - name: confidence
        type: enum
        required: true
        values: [weak, moderate, strong]
      - name: uses
        type: integer
        required: true
        default: 0
      - name: wins
        type: integer
        required: true
        default: 0
      - name: firstSeenAt
        type: timestamp
        required: true
      - name: lastUsedAt
        type: timestamp
        required: false
      - name: retiredAt
        type: timestamp
        required: false
        description: set when its confidence drops after a losing test; kept, never deleted
    constraints:
      - confidence weak starts at one post; moderate at three; strong at five with at least two wins
      - a retired entry is kept and can be re-evidenced, never deleted
      - evidenceSummary names real numbers taken from facts, never adjectives

  - name: WeeklyAnalysis
    description: >
      Monday's reading of the week: sales first, then one named bottleneck with
      the numbers behind it, and the comparison against the week before.
    owner: FounderMind
    attributes:
      - name: analysisId
        type: identifier
        required: true
        unique: true
      - name: weekStart
        type: date
        required: true
      - name: weekEnd
        type: date
        required: true
      - name: salesCount
        type: integer
        required: true
      - name: revenuePaise
        type: integer
        required: true
      - name: clicks
        type: integer
        required: true
      - name: visits
        type: integer
        required: true
      - name: reach
        type: integer
        required: true
      - name: weakestGate
        type: enum
        required: true
        values: [impressions, engagement, clicks, visits, sales]
      - name: gateNumbers
        type: text
        required: true
        description: this stage's number, the stage before it, and the best previous week, as text
      - name: comparedToAnalysisId
        type: reference
        required: false
        references: WeeklyAnalysis
      - name: createdAt
        type: timestamp
        required: true
    constraints:
      - exactly one weakest gate per analysis, never two
      - sales are read first and are the gate that decides the stop-loss
      - per-post reach is part of the analysis, alongside the account total
      - weeks with zero sales still produce an analysis
    relationships:
      - to: PlanChange
        cardinality: one-to-many
        direction: WeeklyAnalysis proposes zero or one PlanChange

  - name: PlanChange
    description: >
      A proposed change to how the AI works, with the evidence for it and the
      three choices it considered. Crosses into the queue as a plan_change item.
    owner: FounderMind
    attributes:
      - name: planChangeId
        type: identifier
        required: true
        unique: true
      - name: analysisId
        type: reference
        required: true
        references: WeeklyAnalysis
      - name: weakestGate
        type: enum
        required: true
        values: [impressions, engagement, clicks, visits, sales]
      - name: options
        type: list
        required: true
        description: three candidate changes, each with why it might work
      - name: chosen
        type: text
        required: true
        description: the one proposed, and the evidence behind it
      - name: expectedEffect
        type: text
        required: true
        description: one measurable sentence, e.g. "clicks per 1,000 views above 12"
      - name: baselineSalesCount
        type: integer
        required: true
        description: sales in the four weeks before the change — the comparison AC14.4.2 needs
      - name: baselineGateValue
        type: number
        required: true
        description: the targeted gate's rate in the week before the change
      - name: state
        type: enum
        required: true
        values: [proposed, approved, applied, reverted, rejected]
        default: proposed
      - name: appliedAt
        type: timestamp
        required: false
      - name: outcomeMeasuredAt
        type: timestamp
        required: false
      - name: outcome
        type: enum
        required: false
        values: [improved, flat, worse]
    constraints:
      - only an approved plan change may alter what the next run drafts
      - an edited plan change returns to proposed and needs approval again
      - a change measured worse is reported as a failure with a revert proposed, never quietly kept
    relationships:
      - to: WeeklyAnalysis
        cardinality: many-to-one
        direction: PlanChange belongs to one WeeklyAnalysis

  - name: StopLossState
    description: >
      The counter that decides when the AI must stop. The pause itself lives in
      u1's WorkspaceSettings, because that is the single pause the clock obeys
      (C18): this unit may set it, and may never clear it.
    owner: FounderMind
    attributes:
      - name: stopLossStateId
        type: identifier
        required: true
        unique: true
      - name: consecutiveZeroSaleWeeks
        type: integer
        required: true
        default: 0
      - name: firedAt
        type: timestamp
        required: false
        description: when the counter reached four and u1's pause was set
      - name: reason
        type: text
        required: false
        description: one plain sentence for the pause summary
      - name: lastCountedWeekStart
        type: date
        required: false
        description: the last week counted, so a re-run analysis cannot count it twice
      - name: updatedAt
        type: timestamp
        required: true
    constraints:
      - the pause is u1's WorkspaceSettings.paused, written only through C18's pause()
      - this unit may call pause() and may never call resume(); resume is owner-only in u1
      - a week counts once, keyed by lastCountedWeekStart
      - a week with at least one delivered sale resets the counter to zero
```

## Summary

| Entity | Why it exists |
|---|---|
| **Run** | One attempt, with its angle, its counts, its spend and its honest outcome. This is what "a run producing nothing is recorded as producing nothing" actually means. |
| **PlaybookEntry** | The memory that makes the AI get sharper — a pattern, the posts that prove it, and a confidence that starts weak and has to earn strong. |
| **WeeklyAnalysis** | Monday's reading, sales first, one bottleneck, the numbers beside it. |
| **PlanChange** | The proposal, its three options, what it expects, and whether it worked. |
| **StopLossState** | One row that decides whether the machine is allowed to keep going. |

Drafts are **not** owned here. A draft becomes a `QueueItem` in u1 the moment it is created; u3 writes it through C4 and keeps no copy. That is deliberate: one record of what the owner approved, not two that can disagree.
