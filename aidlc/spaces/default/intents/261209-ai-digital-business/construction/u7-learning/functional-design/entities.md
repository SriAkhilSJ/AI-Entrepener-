# Entities — U7 Learning

The records and derived projections U7 owns: the C7 MetricsVault projection (facts + derived daily rollup), pattern playbook entries, weekly analyses, experiments, and plan changes. Every record carries `projectId`. U7 reads DecisionRecord from U3 only through U3's typed decision store, creates ReviewItems only through U4 `reviewDesk.submitReviewItem`/reads them through `getReviewItem`/`getApproval`, reads metrics only through its own C7 `MetricsPort` projection (never U5 `InsightSnapshot`/U6 `Sale`/Ledger tables), calls U1 `ProjectRegistry.applyApprovedNicheChange` to apply an approved niche change, and appends U1 audit entries. U7 never publishes, sells, charges, reserves, approves a ReviewItem, or writes another unit's tables.

Sources: `inception/units-generation/unit-of-work.md` (U7 Learning), `requirements-analysis/requirements.md` (FR9.1–9.3, FR2.3), `user-stories/stories.md` (US12, US13), `domain-design/components.md` (LearningLoop, MetricsVault), and contracts C7, C9, C13, C14.

```yaml
entities:
  - name: MetricFact
    description: One idempotent C7 fact recorded through MetricsPort.recordFact; the source of truth for U7's derived metrics projection (U7 never reads source-unit tables).
    attributes:
      - {name: factId, type: string, required: true, description: "C7 idempotency key exactly as supplied; non-blank; idempotent per project"}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: enum, required: true, values: [impression, reach, click, sale, spend, comment, dm]}
      - {name: occurredAt, type: timestamp, required: true}
      - {name: payload, type: object, required: true, default: "{}"}
      - {name: recordedAt, type: timestamp, required: true}
    constraints:
      - "every fact is project-scoped; recording for a missing/foreign project is NotFound/INVALID_INPUT and writes nothing"
      - "unique (projectId, factId) with ON CONFLICT (project_id, fact_id) DO NOTHING so a replay records nothing new; the same factId in another project is a separate idempotency key and is never treated as a duplicate of this project's fact"
      - "kind is the closed C7 enum; occurredAt must parse as a valid ISO-8601 timestamp; payload must be a bounded JSON object and must never contain customer PII, secrets, raw webhook bodies or card data (C7/U5/U6 payload contracts already exclude them; U7 rejects forbidden key names and never logs payload)"
      - "MetricDailyRollup is updated in the same transaction only when a new MetricFact row is inserted; duplicate factId leaves both fact and rollup unchanged"
      - "facts are never deleted or edited; readMetrics is derived only from this project's facts/rollup"

  - name: MetricDailyRollup
    description: Derived daily aggregate of MetricFact per project/UTC date/kind, reconstructible from MetricFact and never a source of truth by itself.
    attributes:
      - {name: projectId, type: identifier, required: true}
      - {name: date, type: string, required: true, description: "YYYY-MM-DD (UTC date of occurredAt)"}
      - {name: kind, type: enum, required: true, values: [impression, reach, click, sale, spend, comment, dm]}
      - {name: count, type: integer, required: true, min: 0, default: 0}
      - {name: amountMinor, type: integer, required: true, min: 0, default: 0, description: "sum of integer revenueMinor/amountMinor paise for sale/spend facts; 0 for other kinds"}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "unique (projectId, date, kind); rows are derived and can be rebuilt from MetricFact"
      - "count and amountMinor are non-negative integers; a duplicate fact never increments them twice"
      - "project-scoped; readMetrics never returns another project's rollup"

  - name: PlaybookEntry
    description: A pattern with evidence and confidence for a project; retired patterns are kept forever with their evidence. The `evidence` array is a logical read model assembled from immutable rows in the append-only `learning_playbook_evidence` child table (one row per evidence item; PlaybookEntry rows stay bounded with no inline unbounded array).
    attributes:
      - {name: entryId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: patternKey, type: string, required: true, description: "stable normalized key, e.g. weak-gate:<gate> or pivot:<scope>:<kind>"}
      - {name: kind, type: enum, required: true, values: [weak_gate, hook, format, angle, offer, cta]}
      - {name: gate, type: enum, required: false, values: [reach, engagement, clicks, sales]}
      - {name: pattern, type: string, required: true}
      - {name: evidence, type: array, required: true, logical: true, persisted_as: "learning_playbook_evidence rows assembled on read", shape: "[{evidenceId, analysisId?, experimentId?, planChangeId?, decisionId?, observed, expected, outcome?, recordedAt}]"}
      - {name: confidence, type: enum, required: true, values: [low, medium, high]}
      - {name: state, type: enum, required: true, values: [Active, Retired]}
      - {name: retiredAt, type: timestamp, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "unique (projectId, patternKey); evidence is append-only and persisted as immutable rows in learning_playbook_evidence (unique evidenceId, index (projectId, playbookEntryId, recordedAt), insert-only in the same transaction as the confidence update; existing rows never removed/edited and all rows retained forever); PlaybookEntry row is bounded and holds no inline evidence array"
      - "state Retired requires retiredAt and can never return to Active; retirement keeps the entry and every evidence item forever (no delete operation exists)"
      - "confidence is one deterministic function over the full evidence array: S = count of outcomes improved/Succeeded, N = count of outcomes worse/Failed, net = S - N; high when net >= 2, medium when net === 1, low when net <= 0; neutral/Inconclusive outcomes do not affect net; evidence is only appended so a negative outcome increases N and deterministically lowers confidence without erasing any evidence"
      - "no customer PII, secrets or raw facts in pattern/evidence; project-scoped"

  - name: WeeklyAnalysis
    description: One analysis per project ISO week using the contract C7 rolling 7-day window, naming the weakest funnel gate, the pattern behind it, at most one proposed change, and any owner question after three failures.
    attributes:
      - {name: analysisId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: weekKey, type: string, required: true, description: "ISO week YYYY-Www of windowEnd in IST (e.g. 2026-W50); idempotency key per project/week"}
      - {name: windowStart, type: timestamp, required: true, description: "windowEnd - 7 days (rolling 7-day C7 default); inclusive"}
      - {name: windowEnd, type: timestamp, required: true, description: "analysis run instant captured on first run of the weekKey; exclusive"}
      - {name: state, type: enum, required: true, values: [NotEnoughData, Ready]}
      - {name: weakestGate, type: enum, required: false, values: [reach, engagement, clicks, sales]}
      - {name: gateNumbers, type: object, required: true, default: "{}", description: "counts and rates: reach, engagement, clicks, sales, rates{engagement,clicks,sales}, factsUsed; empty for NotEnoughData"}
      - {name: patternSummary, type: string, required: false, description: "deterministic text naming the weakest gate and the PlaybookEntry/DecisionRecord pattern behind it; 'not enough data' when NotEnoughData"}
      - {name: proposedPlanChangeId, type: identifier, required: false, unique: true}
      - {name: experimentId, type: identifier, required: false}
      - {name: ownerInputRequired, type: boolean, required: true, default: false}
      - {name: ownerQuestion, type: string, required: false}
      - {name: ownerAnswer, type: string, required: false}
      - {name: answeredAt, type: timestamp, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "unique (projectId, weekKey); one analysis per project/ISO week; first run of the weekKey fixes windowEnd = run now and windowStart = windowEnd - 7 days (rolling 7-day C7 default, not calendar week); re-running the same weekKey returns the existing analysis unchanged and never creates a second PlanChange/Experiment"
      - "state NotEnoughData when no MetricFact falls in [windowStart, windowEnd): weakestGate null, gateNumbers {}, patternSummary 'not enough data', proposedPlanChangeId null, experimentId null, ownerInputRequired false; proposes no change and creates no experiment"
      - "state Ready names exactly one weakestGate and non-empty gateNumbers/patternSummary; proposedPlanChangeId is at most one"
      - "ownerInputRequired true after three failed changes with ownerQuestion set; ownerAnswer/answeredAt record the owner's explicit response; no automatic PlanChange is proposed while ownerInputRequired is true"
      - "project-scoped; no other project's facts/pattern/plan change may be referenced"

  - name: Experiment
    description: One measured test attached to one PlanChange, measuring whether the change moved the weakest gate toward its target after one week.
    attributes:
      - {name: experimentId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: planChangeId, type: identifier, required: true, unique: true}
      - {name: analysisId, type: identifier, required: true}
      - {name: hypothesis, type: string, required: true}
      - {name: gate, type: enum, required: true, values: [reach, engagement, clicks, sales]}
      - {name: baselineValue, type: number, required: true, description: "gate value from proposing analysis: reach count for gate reach; conversion rate engagement/clicks/sales for conversion gates"}
      - {name: targetValue, type: number, required: true, description: "baseline > 0 ? baseline * 1.2 : (gate === 'reach' ? 1 : 0.01)"}
      - {name: status, type: enum, required: true, values: [Planned, Running, Succeeded, Failed, Inconclusive]}
      - {name: startedAt, type: timestamp, required: false, description: "set when PlanChange becomes Applied and experiment enters Running"}
      - {name: evaluatedAt, type: timestamp, required: false}
      - {name: resultValue, type: number, required: false, description: "evaluation-window gate value using the same type as baselineValue (reach count or conversion rate)"}
      - {name: failureReason, type: string, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "one Experiment per PlanChange (unique planChangeId); project-scoped"
      - "hypothesis non-blank; baselineValue/targetValue/resultValue finite non-negative numbers; baselineValue and resultValue use the SAME gate value type: reach = reach count; engagement = rate engagement/reach (or 0); clicks = rate clicks/engagement (or 0); sales = rate sales/clicks (or 0); counts are never compared against rates; targetValue = baselineValue > 0 ? baselineValue * 1.2 : (gate === 'reach' ? 1 : 0.01)"
      - "state machine Planned -> Running (PlanChange Applied) -> Succeeded | Failed | Inconclusive; terminal states never change; evaluation happens in a later WeeklyAnalysis at least 7 days after startedAt"
      - "Succeeded when resultValue >= targetValue; Failed when usable data exists and resultValue < targetValue; Inconclusive when the evaluation window has no usable data for the gate; Inconclusive does not count as a failure and moves the PlanChange to terminal Inconclusive"

  - name: PlanChange
    description: U7's proposed single change (offer, format, angle or niche) with evidence from a U3 DecisionRecord, bound to a U4 ReviewItem/Approval and measured by one Experiment.
    attributes:
      - {name: planChangeId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: scope, type: enum, required: true, values: [offer, format, angle, niche]}
      - {name: current, type: string, required: true}
      - {name: proposed, type: string, required: true}
      - {name: evidence, type: object, required: true, shape: "{decisionId, observed, expected}"}
      - {name: attempt, type: integer, required: true, min: 1, max: 3, description: "1..3 consecutive failure attempt; after three failed changes owner is asked"}
      - {name: state, type: enum, required: true, values: [Proposed, Approved, Applied, Succeeded, Failed, Inconclusive, Rejected, Superseded]}
      - {name: reviewItemId, type: identifier, required: true, description: "U4 ReviewItem returned by submitReviewItem (kind niche_change when scope niche; otherwise plan_change)"}
      - {name: approvalId, type: identifier, required: false, description: "U4 Active Approval id resolved via reviewDesk.getApprovalForItem(db, projectId, reviewItemId) and re-verified via reviewDesk.getApproval after owner approval; stored when PlanChange becomes Approved"}
      - {name: contentHash, type: string, required: true, description: "ReviewItem contentHash from U4/shared reviewContentHash"}
      - {name: version, type: integer, required: true, min: 1}
      - {name: appliedAt, type: timestamp, required: false}
      - {name: evaluatedAt, type: timestamp, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "scope niche requires U4 ReviewItem kind niche_change and Active Approval bound to exact planChangeId/version/contentHash before applying; every other scope uses ReviewItem kind plan_change and also requires owner approval (nothing public changes without one)"
      - "evidence.decisionId must reference an existing same-project U3 DecisionRecord via decisionStore.getDecision; evidence observed/expected non-blank; for path (a) initial/Brain/owner proposals scope/current/proposed must match that DecisionRecord's proposedChange (when the record supplies one) and isNicheChange iff scope niche and the DecisionRecord must not already have produced an attempt-1 PlanChange; for path (b) failure-pivot proposals (attempt 2..3) the failed plan's same-project DecisionRecord is reused with only same-project existence and matching evidence.decisionId required, with no proposedChange match"
      - "attempt must equal 1 + the project's current consecutive Failed PlanChange count and be 1..3; a proposal is refused while another PlanChange is Proposed/Approved/Applied, while ownerInputRequired is true, or when three consecutive failures have already occurred (owner question instead)"
      - "at most one active PlanChange per project (partial unique on projectId where state in Proposed, Approved, Applied; terminal Succeeded, Failed, Inconclusive, Rejected, Superseded are excluded); rows are never deleted"
      - "no PlanChange is applied on U4 submission; Proposed -> Approved only after U7 reads getReviewItem (kind matching scope, subjectId planChangeId, state Approved, version/contentHash match), resolves the Active Approval via getApprovalForItem(db, projectId, reviewItemId) and verifies it via getApproval (Active, itemId = reviewItemId, version/contentHash match); Rejected on ReviewItem Rejected; Approved -> Applied only when owner-approved niche is applied through U1 applyApprovedNicheChange (scope niche) or non-niche plan is adopted (Applied, records appliedAt); Applied -> Succeeded/Failed/Inconclusive from Experiment evaluation (Inconclusive is terminal and frees the active-plan guard); Superseded if the active proposal is replaced before approval"
      - "U7 never creates an Approval/Authorization or marks a ReviewItem Approved; it only submits the ReviewItem via U4 and reads approval state"
      - "project-scoped; no PII/secrets in current/proposed/evidence"
```

## Summary

Six records: `MetricFact` (C7 idempotent fact/projection source), `MetricDailyRollup` (derived daily projection), `PlaybookEntry` (patterns + evidence + confidence, retired entries kept), `WeeklyAnalysis` (one per project/week with weakest gate, pattern, at most one proposal, owner question after three failures), `Experiment` (one measured test per PlanChange), and `PlanChange` (offer/format/angle/niche proposal bound to U4 ReviewItem/Approval and measured by an Experiment). U7 owns no source-of-truth business data other than these records; it never writes U5/U6/U3/U4 tables, and applies an approved niche only through U1 `ProjectRegistry.applyApprovedNicheChange`.
