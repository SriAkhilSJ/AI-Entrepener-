# Business Rules — U7 Learning

```yaml
rules:
  - id: BR7.1
    statement: U7 implements C7 MetricsPort as an idempotent project-scoped fact projection, never reading source-unit tables and never storing or logging customer PII or secrets.
    category: validation
    applies_to: MetricFact, MetricDailyRollup, MetricsPort
    trigger: recordFact(fact) or readMetrics(projectId, range) is called
    logic: IF recordFact(fact) is called THEN validate factId is a non-blank string, projectId resolves to an existing project, kind is one of impression|reach|click|sale|spend|comment|dm, occurredAt parses as valid ISO-8601, payload is a bounded plain JSON object and contains no forbidden PII/secret keys (email, name, phone, address, card, token, secret, raw webhook body, free text/caption/message) and has a bounded serialized size; insert MetricFact with unique (projectId, factId) and ON CONFLICT (project_id, fact_id) DO NOTHING (idempotency is project-scoped; the same factId in another project is a separate fact and is never dropped as a duplicate); ONLY when one row was inserted, update MetricDailyRollup for (projectId, UTC date of occurredAt, kind) in the SAME transaction: count = count + 1 and amountMinor = amountMinor + (for kind sale: integer payload.revenueMinor if present else integer payload.amountMinor else 0; for kind spend: integer payload.amountMinor else 0; otherwise 0); a duplicate (projectId, factId) returns success and changes neither fact nor rollup; readMetrics(projectId, {from,to}) validates same-project scope and range, reads this project's rollup/facts only, returns measured=false with zero totals and daily [] when no fact falls in the inclusive [from,to] range, otherwise measured=true with totals {impressions=sum kind impression, reach=sum kind reach, clicks=sum kind click, sales=sum kind sale, revenueMinor=sum sale amountMinor}, daily rows for dates with data sorted ascending carrying exactly the C7 MetricsView daily fields {date, impressions, clicks, sales, revenueMinor} (no reach field in daily rows), and asOf = max recordedAt in range (ISO) or injected clock now when empty; U7 never reads InsightSnapshot/Publication/Sale/Ledger or any other unit's tables directly, never logs payload, and no paid provider call is made
    violation: a replay doubles no metric; readMetrics never leaks another project or invents a zero for unmeasured data; no PII/secret crosses U7 logs or projection
    source: FR9.1, FR2.3, NFR1, NFR10

  - id: BR7.2
    statement: MetricDailyRollup is a derived projection reconstructed from MetricFact, and U7 supplies the production MetricsPort implementation to existing unit dependency seams without changing their contracts.
    category: consistency
    applies_to: MetricDailyRollup, MetricFact, MetricsPort
    trigger: projection rebuild, duplicate recordFact, or production wiring of U3/U5/U6 metrics port
    logic: IF a projection rebuild runs THEN truncate/rebuild MetricDailyRollup for the project from MetricFact and produce identical totals/readMetrics output; U7 exposes createMetricsVaultPort(db, {now}) implementing C7 recordFact/readMetrics and other units' runtimes default to it additively (existing injected test stubs keep working); U7 never owns source facts from U5/U6/U7 outside its own MetricFact rows
    violation: the derived projection is reproducible and source facts are never mutated by U7
    source: FR9.1, FR2.3

  - id: BR7.3
    statement: Weekly analysis follows the contract C7 default rolling 7-day window (not a calendar week), one analysis per project ISO week; a window with no facts is "not enough data" and proposes no change or experiment.
    category: policy
    applies_to: WeeklyAnalysis, Experiment, PlanChange
    trigger: weekly analysis job or owner run
    logic: IF weekly analysis runs THEN compute the C7 rolling window: windowEnd = run instant now on the first run for an ISO week key (weekKey = ISO week YYYY-Www of windowEnd in IST), windowStart = windowEnd - 7 days; collect MetricFact facts for the project with occurredAt in [windowStart, windowEnd); require project scope and unique (projectId, weekKey) upsert by analysisId; IF an analysis already exists for (projectId, weekKey) THEN return it unchanged (idempotent; no second analysis, PlanChange or Experiment and the stored window bounds are not shifted); IF zero facts THEN set WeeklyAnalysis state NotEnoughData, weakestGate null, gateNumbers {}, patternSummary 'not enough data', proposedPlanChangeId null, experimentId null, ownerInputRequired false and create/update NO PlanChange, Experiment or PlaybookEntry, audit and log; IF facts exist THEN state Ready; tick job kind learning_weekly_analysis invokes this for Active projects in Assisted/Autonomous modes via dedicated tick-token route POST /api/learning/tick; in Advisory an explicit owner run is required and no scheduled job auto-runs
    violation: a window with no data never invents numbers or proposes a change; one analysis per project/weekKey using the rolling 7-day window
    source: FR9.1, FR9.2, AC12.1.1, AC12.1.3

  - id: BR7.4
    statement: A week with data names exactly one weakest funnel gate and the pattern behind it, deterministically from recorded facts and Playbook/DecisionRecord evidence.
    category: computation
    applies_to: WeeklyAnalysis, PlaybookEntry
    trigger: weekly analysis with facts
    logic: IF weekly analysis has facts THEN compute gate counts from MetricFact in [windowStart, windowEnd): reach = sum of integer payload.value for kind reach when present else count of reach facts; engagement = sum of payload.value for kind comment and dm when present else count of comment+dm facts; clicks = sum of payload.value for kind click when present else count of click facts; sales = count of kind sale facts (revenueMinor summed separately as payload.revenueMinor ?? payload.amountMinor); rates: engagementRate = reach>0 ? engagement/reach : 0, clickRate = engagement>0 ? clicks/engagement : 0, saleRate = clicks>0 ? sales/clicks : 0; choose weakestGate as the gate among engagement, clicks, sales (conversion gates with denominator > 0) having the smallest rate, ties resolved in order engagement -> clicks -> sales; if reach=0 and no conversion denominator >0, choose reach; store gateNumbers {reach, engagement, clicks, sales, rates{engagement, clicks, sales}, factsUsed}; the experiment gate value for reach is the reach count, and for engagement/clicks/sales is the matching rate from gateNumbers.rates (counts and rates are never compared against each other); pattern behind it = active PlaybookEntry with patternKey weak-gate:<weakestGate> if present, otherwise upsert that weak-gate pattern entry with evidence from this analysis/DecisionRecord; patternSummary is deterministic text naming weakestGate and the pattern (never invented model text); U7 reads DecisionRecord only via U3 decisionStore.getDecision/listDecisions and never writes U3 tables
    violation: numbers never depend on a model; exactly one weakest gate and one named pattern are recorded with evidence
    source: FR9.1, AC12.1.1, AT19

  - id: BR7.5
    statement: The playbook stores patterns with evidence and confidence; retired patterns and all their evidence are kept forever and never deleted.
    category: lifecycle
    applies_to: PlaybookEntry
    trigger: recording evidence, raising/lowering confidence, or retiring a pattern
    logic: IF a pattern outcome is recorded THEN append one evidence item {analysisId?, experimentId?, planChangeId?, decisionId?, observed, expected, outcome?, recordedAt} to PlaybookEntry.evidence without removing or editing earlier evidence and recompute confidence deterministically over the FULL evidence array: S = count of outcomes improved/Succeeded, N = count of outcomes worse/Failed, net = S - N; confidence = high when net >= 2, medium when net === 1, low when net <= 0 (neutral/Inconclusive outcomes are ignored in net); appending a negative outcome increases N and therefore deterministically lowers or keeps confidence while never erasing evidence; IF a pattern is retired THEN set state Retired and retiredAt=now via a state-conditional update; a Retired entry can never return to Active and cannot be deleted or have evidence removed (no delete operation exists); evidence/pattern contain no customer PII/secrets
    violation: retired patterns and their evidence are never lost and confidence always reflects all evidence
    source: FR9.1, AC12.1.2

  - id: BR7.6
    statement: LearningLoop.propose(change) validates the PlanChange against a same-project U3 DecisionRecord and the failure attempt, submits exactly one U4 ReviewItem (niche_change for niche, plan_change otherwise), and never approves or applies anything.
    category: authorization
    applies_to: PlanChange, U3 DecisionRecord, U4 ReviewItem
    trigger: C13 propose(change) from Brain/owner/weekly analysis
    logic: IF propose(change) is called THEN validate projectId same scope; read U3 DecisionRecord via decisionStore.getDecision(db, projectId, change.evidence.decisionId) and require it exists same-project; require attempt = 1 + count of consecutive Failed PlanChanges for the project (reset by Succeeded or owner answer) and attempt in 1..3; refuse if ownerInputRequired is true, or if a PlanChange for the project is already Proposed/Approved/Applied; EVIDENCE VALIDATION has two explicit paths: (a) initial/Brain/owner proposal (attempt may be any 1..3 but the DecisionRecord has never been used for an attempt-1 PlanChange in this project) requires decision.proposedChange to match scope/current/proposed/evidence {decisionId, observed, expected} and isNicheChange === (scope==='niche'); (b) U7 failure-pivot proposal (attempt 2..3 only, created by createPivotPlanChange after a Failed attempt whose evidence.decisionId equals change.evidence.decisionId) may reuse the failed plan's same-project DecisionRecord without requiring decision.proposedChange to match, while still requiring the record exists same-project and attempt = failureStreak+1; an attempt-1 PlanChange for the same DecisionRecord already existing is refused so a DecisionRecord starts at most one independent chain; generate planChangeId, set preview = {proposed, current, scope, evidence:{decisionId, observed, expected}}, call U4 reviewDesk.submitReviewItem(db, projectId, {kind: scope==='niche' ? 'niche_change' : 'plan_change', subjectId: planChangeId, preview, version: 1}, {actor:'owner' or 'system', now}) and store returned reviewItemId/contentHash/version with state Proposed; audit learning.plan_change; the C13 wrapper returns exactly {reviewItemId}, while the internal owner-route shape may also expose planChangeId; U7 never calls approveItem and never marks a ReviewItem Approved, never writes U4 tables directly, never publishes/sells/reserves
    violation: no plan change exists without a same-project DecisionRecord and evidence; no change is approved or applied by U7
    source: FR9.2, AC12.1.4, AC13.1.2, AC13.1.3, C13

  - id: BR7.7
    statement: Plan approval is synced from U4 by exact ReviewItem/Approval binding; an approved niche change is applied only through U1 ProjectRegistry, and an applied plan starts its Experiment.
    category: authorization
    applies_to: PlanChange, Experiment, U4 ReviewItem, U4 Approval, U1 ProjectRegistry
    trigger: owner approval/rejection in U4, U7 sync route or scheduled sync
    logic: IF syncPlanChangeApproval(projectId, planChangeId) runs THEN read U4 accessors reviewDesk.getReviewItem(db, projectId, planChange.reviewItemId) and reviewDesk.getApprovalForItem(db, projectId, planChange.reviewItemId) to resolve the Active Approval for that ReviewItem, then verify it with reviewDesk.getApproval(db, projectId, resolved.approvalId); require ReviewItem kind equals niche_change for scope niche else plan_change, subjectId = planChangeId, state Approved (or Rejected -> PlanChange state Rejected) and version/contentHash equal PlanChange, resolved Approval state Active with itemId = reviewItemId and version/contentHash matching; set approvalId = resolved.approvalId and PlanChange Approved; IF scope==='niche' THEN call U1 typed port applyApprovedNicheChange(db, ownerId, projectId, {niche: proposed, planChangeId, approvalId, contentHash}, {now}) and set PlanChange Applied/appliedAt only after U1 returns success (U1 validates owner/project and niche 1..200 chars and appends project.niche_changed audit; idempotent same-niche call makes no second change); ELSE set PlanChange Applied/appliedAt after approval (U7 never changes project/strategy/content itself); on Applied create one Experiment Planned from PlanChange+weakestGate or reuse existing, then atomically set Experiment Running with startedAt=now; every sync/transition audits learning.plan_change and logs closed event; U7 never creates/approves Approval or Authorization
    violation: unapproved or stale content can never apply; niche is changed only by U1 typed port under exact Active Approval; every applied plan has one running Experiment
    source: FR9.2, AC12.1.4, AC13.1.3, C9, C13

  - id: BR7.8
    statement: An experiment is evaluated in a later weekly analysis at least seven days after it started; the measured gate decides Succeeded, Failed or Inconclusive using recorded facts.
    category: measurement
    applies_to: Experiment, PlanChange, PlaybookEntry
    trigger: weekly analysis while an Experiment is Running and now >= startedAt + 7 days
    logic: IF a Running Experiment is due THEN compute the experiment gate's value for the evaluation window using the same gate formulas as BR7.4: for gate reach resultValue = reach count; for engagement/clicks/sales resultValue = the matching rate from the evaluation analysis gateNumbers.rates (or 0 when denominator is 0), the SAME type as baselineValue; IF the gate has no usable facts in the window (including NotEnoughData window for that gate) THEN mark Experiment Inconclusive (terminal), move PlanChange to terminal Inconclusive (frees the active-plan guard so a later week may propose again), record no failure, no playbook outcome and no pivot; ELSE IF resultValue >= targetValue THEN mark Experiment Succeeded, PlanChange Succeeded, append supportive evidence (outcome Succeeded) and recompute confidence using BR7.5 net formula, reset consecutive failure streak to 0; ELSE mark Experiment Failed with failureReason naming observed vs target, PlanChange Failed, append negative evidence (outcome Failed) and recompute confidence using BR7.5 net formula (never erase), increment consecutive failure streak and follow BR7.9; targetValue = baselineValue>0 ? baselineValue*1.2 : (gate==='reach' ? 1 : 0.01); baselineValue = the analysis gate value (reach count for reach; rates.engagement/clicks/sales for conversion gates) from the analysis that proposed the PlanChange, default 0; evaluatedAt=now, resultValue recorded
    violation: outcomes are measured only from recorded facts and never guessed; a success resets failure pressure; an inconclusive test is not silently called a failure
    source: FR9.1, FR9.2, AC12.1.1, AC12.1.4, AT19, AT20

  - id: BR7.9
    statement: On failure U7 changes one thing in offer, format or angle, records why and keeps going, and after three failed changes stops and asks the owner instead of trying a fourth.
    category: policy
    applies_to: PlanChange, Experiment, WeeklyAnalysis
    trigger: Experiment failed in weekly analysis
    logic: IF an Experiment is Failed THEN compute consecutive failure streak = count of Failed PlanChanges for the project since the last Succeeded or owner answer; IF streak >= 3 THEN set the current WeeklyAnalysis ownerInputRequired=true and ownerQuestion naming the weakest gate and that three changes did not improve it, append audit learning.owner_question and log closed event, and create NO new PlanChange/Experiment; ELSE create next pivot PlanChange via internal createPivotPlanChange with attempt = streak+1 (2 or 3), scope = nextPivotScope(failed.scope) where offer->format->angle->offer and niche->offer (never auto-niche), current = failed.proposed, proposed = deterministic proposal text naming nextPivotScope, failed.scope, weakestGate and that the prior change missed its target (records why), evidence = {decisionId: failed.evidence.decisionId, observed: 'result '+resultValue+' vs target '+targetValue, expected: 'target '+targetValue}; this reuses the failed plan's same-project DecisionRecord under BR7.6 path (b) (allowed for attempts 2..3 only; no DecisionRecord.proposedChange match required, decision still exists same-project); submit through U4 reviewDesk.submitReviewItem as kind plan_change (never niche_change automatically), state Proposed, audit learning.plan_change with reason pivot_after_failure; IF owner answers via recordOwnerAnswer(projectId, analysisId, answer) THEN require non-blank answer <=500, set WeeklyAnalysis ownerAnswer/answeredAt and ownerInputRequired=false, audit learning.owner_answered (do not log answer text), reset failure streak for the next proposal; no public action is taken by U7 itself
    violation: only one thing changes per failure; a niche change is never auto-proposed; after three failures the system asks the owner and waits
    source: FR9.2, AC12.1.4, AT20

  - id: BR7.10
    statement: U7 respects the project's autonomy mode and M1: Advisory only runs on owner request and recommends; Assisted and Autonomous may run scheduled analysis/pivot internally, but every plan change still becomes a U4 ReviewItem and nothing public happens without the owner's decision.
    category: authorization
    applies_to: WeeklyAnalysis, PlanChange, U4 ReviewItem, U1 ProjectRegistry
    trigger: scheduled weekly job, owner learning route, or proposal creation under the project's autonomyMode
    logic: IF project autonomyMode is Advisory THEN scheduled learning_weekly_analysis skips the project; owner-triggered analysis/proposal runs, records recommendations and creates ReviewItems normally; IF Assisted or Autonomous THEN scheduled job may run analysis and create proposals/experiments internally; in all modes every PlanChange (offer/format/angle/niche) is submitted as a U4 ReviewItem and is never approved or applied without U4 Active Approval; U7 never publishes, sends, sells, charges, reserves, creates listings or approves anything; owner session + CSRF required on owner learning routes, tick token on tick/job route
    violation: autonomy never bypasses owner approval and Advisory never auto-initiates work
    source: FR9.3, AC13.1.1, AC13.1.2, AC13.1.3, FR9.2

  - id: BR7.11
    statement: Every U7 record is project-scoped and U7 touches other units only through typed ports, with no secret/PII in logs or records and no paid provider call in its deterministic analysis.
    category: isolation
    applies_to: all U7 entities
    trigger: every U7 read, write, scheduled job and route
    logic: IF any U7 record is read/written THEN filter by scope(projectId); foreign records are NotFound/NOT_FOUND; U7 reads U3 through decisionStore.getDecision/listDecisions, U4 through reviewDesk.submitReviewItem/getReviewItem/getApproval, U1 through applyApprovedNicheChange/project read for autonomy/owner, U2 through job runner/audit, C7 as its own implementation; never reads U5 InsightSnapshot/Publication or U6 Sale/ClickOut/Ledger tables; logs/metrics/audit use closed safe fields (projectId, analysisId, planChangeId, experimentId, weakestGate, state, attempt, outcome, counts) and never PII, secrets, raw provider payloads or free-text owner answer; records are append/history-preserving (no deletion of retired patterns, weekly analyses, plan changes or experiments); no paid model/search/provider call is made by weekly analysis
    violation: no cross-project leak and no secret/PII in logs; U7 boundaries are typed and deterministic
    source: FR11.2, FR11.4, FR11.5, NFR1, NFR7
```

## Summary

| Rule | In one line | Source |
|---|---|---|
| BR7.1 | C7 MetricsPort recordFact idempotent project-scoped fact + derived daily rollup; readMetrics honest unmeasured; no PII/source table reads | FR9.1, FR2.3, NFR1, NFR10 |
| BR7.2 | Daily rollup reconstructible from facts; U7 port wired additively into U3/U5/U6 runtimes | FR9.1, FR2.3 |
| BR7.3 | Rolling 7-day C7 default window, one analysis per project/weekKey; zero facts -> "not enough data", no change/experiment; Advisory owner-run only | FR9.1, FR9.2, AC12.1.1, AC12.1.3 |
| BR7.4 | Deterministic weakest gate from recorded facts + named pattern from Playbook/DecisionRecord | FR9.1, AC12.1.1, AT19 |
| BR7.5 | Playbook patterns append evidence/confidence; retired entries and evidence kept forever, never deleted | FR9.1, AC12.1.2 |
| BR7.6 | PlanChange.propose validates DecisionRecord/attempt, submits one U4 ReviewItem (plan_change/niche_change), never approves/applies | FR9.2, AC12.1.4, AC13.1.2/3, C13 |
| BR7.7 | Approval synced from U4 exact tuple; niche applied only via U1 applyApprovedNicheChange; Applied starts one Experiment | FR9.2, AC12.1.4, AC13.1.3, C9, C13 |
| BR7.8 | Experiment evaluated after 7+ days from facts: Succeeded/Failed/Inconclusive with target formula and pattern confidence update | FR9.1, FR9.2, AC12.1.1/4, AT19/20 |
| BR7.9 | On failure change one thing (offer->format->angle->offer; never auto-niche), record why; after 3 failures ask owner and wait | FR9.2, AC12.1.4, AT20 |
| BR7.10 | Advisory owner-only; Assisted/Autonomous scheduled but every change still U4 ReviewItem; U7 never public-acts | FR9.3, AC13.1.1–3, FR9.2 |
| BR7.11 | Project isolation/typed ports/no secret or PII logs/no paid call/history preserved | FR11.2/11.4/11.5, NFR1/NFR7 |
