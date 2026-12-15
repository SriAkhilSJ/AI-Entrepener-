# Functional Specification — U7 Learning

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic.

Stories implemented here: **US12** (learn and pivot — weekly weakest gate/pattern, playbook kept, not-enough-data week, failure pivot with niche approval and ask after three failures), **US13** (choose autonomy — Advisory/Assisted/Autonomous with M1 owner decision always required for any plan change). **FR9.1–9.3**, **FR2.3** DecisionRecord evidence; **NFR1/NFR7/NFR10** isolation/no secrets/quality-independent-of-cost.

## Workflows

### W1 — MetricsVault projection and C7 MetricsPort

1. U7 implements C7 `MetricsPort` via `createMetricsVaultPort(db, { now })` exposing `recordFact(fact)` and `readMetrics(projectId, range)`. The port is supplied to U3/U5/U6 runtime seams additively; existing injected test stubs keep working.
2. `recordFact` validates `factId` (non-blank), project scope, closed kind `impression|reach|click|sale|spend|comment|dm`, valid ISO `occurredAt`, and a bounded plain JSON `payload` with no forbidden PII/secret keys. It inserts `learning_metric_fact` with unique `(project_id, fact_id)` and `ON CONFLICT (project_id, fact_id) DO NOTHING` (idempotency is project-scoped; the same factId in another project is a separate fact and is never dropped as a duplicate); only when inserted it updates `learning_metric_daily` for `(projectId, UTC date of occurredAt, kind)` in the same transaction: `count + 1`, `amountMinor +` (sale: integer `revenueMinor` else integer `amountMinor` else 0; spend: integer `amountMinor` else 0; other kinds 0). A replay is a no-op; no source-unit table (U5 `InsightSnapshot`/`Publication`, U6 `Sale`/`ClickOut`, Ledger) is read.
3. `readMetrics(projectId, { from, to })` returns the exact C7 `MetricsView`: `measured:false`, zero totals and `daily:[]` when no fact falls in the inclusive range; otherwise `measured:true`, `asOf` = max `recordedAt` (ISO) in range, totals `{impressions, reach, clicks, sales, revenueMinor}` from `kind` sums, and daily rows for dates with data sorted ascending carrying `{date, impressions, clicks, sales, revenueMinor}`. Daily rollup is reconstructible from `learning_metric_fact` (BR7.2).
4. Owner route `GET /api/learning/metrics?projectId=&from=&to=` returns the project-scoped view; another project or foreign owner is 404; no PII/secrets logged.

### W2 — Playbook patterns

1. Every weekly analysis records/updates a `PlaybookEntry` keyed `(projectId, patternKey)` (for the weakest gate `weak-gate:<gate>` and for pivot patterns `pivot:<scope>:<gate>`). Evidence is append-only and persisted as immutable rows in the `learning_playbook_evidence` child table (assembled into the logical `evidence` array on read; `PlaybookEntry` rows stay bounded). Confidence is one deterministic function over the full evidence rows: `S` = count of outcomes `improved`/`Succeeded`, `N` = count of outcomes `worse`/`Failed`, `net = S - N`; `high` when `net >= 2`, `medium` when `net === 1`, `low` when `net <= 0` (neutral/Inconclusive outcomes do not change net). A negative outcome increases `N`, so confidence deterministically lowers or stays while no evidence is erased.
2. `retirePlaybookEntry(projectId, entryId, reason)` sets `state=Retired`, `retiredAt=now` state-conditionally; a Retired entry never returns Active and is never deleted; all evidence stays. Negative experiment outcomes append evidence and lower confidence without erasing prior evidence. Owner routes `GET /api/learning/playbook` and `POST /api/learning/playbook/[entryId]/retire` are owner-session + CSRF protected and project-scoped; log/audit closed safe fields only.

### W3 — Weekly analysis

1. Trigger: dedicated tick-token route `POST /api/learning/tick` (`X-Tick-Token` constant-time against `TICK_SECRET`, bad/missing token 401) runs U2 job kind `learning_weekly_analysis` for Active projects in Assisted/Autonomous modes; in Advisory the job skips the project and an explicit owner call `POST /api/learning/weekly/run` is required. Per the passed contract C7 default (open question resolved as default), the window is **rolling 7 days**, not a calendar week: on the first run for the ISO week `weekKey = YYYY-Www` (ISO week of `windowEnd` in IST), `windowEnd = run now`, `windowStart = windowEnd - 7 days`; facts are those with `occurredAt` in `[windowStart, windowEnd)`.
2. `runWeeklyAnalysis(db, projectId, { now, trigger, ... })` upserts one `WeeklyAnalysis` per `(projectId, weekKey)`; an existing row for the same `weekKey` is returned unchanged (same `analysisId` and stored window bounds; no second analysis, PlanChange or Experiment). It reads MetricFact facts in `[windowStart, windowEnd)` and, when applicable, U3 DecisionRecord via `decisionStore.getDecision`/`listDecisions` (same project only). It never writes U3 tables and never calls a paid model/provider.
3. **Zero facts in the window:** state `NotEnoughData`; `weakestGate` null; `gateNumbers {}`; `patternSummary "not enough data"`; no `proposedPlanChangeId`, no `experimentId`, `ownerInputRequired false`; creates/updates no PlanChange, Experiment or PlaybookEntry; audit `learning.weekly_analysis` and closed log event (`learning.weekly_analysis`).
4. **Facts exist:** state `Ready`; compute counts from MetricFact (reach = sum integer `payload.value` for kind reach else count; engagement = sum integer `payload.value` for comment+dm else count of comment+dm; clicks = sum integer `payload.value` for click else count of click; sales = count of sale facts; revenueMinor sum) and rates `engagement=reach>0?engagement/reach:0`, `clicks=engagement>0?clicks/engagement:0`, `sales=clicks>0?sales/clicks:0`. Choose exactly one `weakestGate`: smallest rate among conversion gates with denominator > 0 in tie order `engagement, clicks, sales`; if no conversion denominator > 0 choose `reach`. Store `gateNumbers {reach, engagement, clicks, sales, rates{engagement, clicks, sales}, factsUsed}`.
5. Pattern behind it: active `PlaybookEntry` for `weak-gate:<weakestGate>` if present, else upsert that pattern entry with this analysis/DecisionRecord evidence; `patternSummary` is deterministic text naming the gate and pattern (no model text). Evaluate any due Running Experiment first (W4 step 2 / BR7.8); if no failure/pivot blocks, and the project has no active PlanChange (`Proposed|Approved|Applied`; terminal `Succeeded|Failed|Inconclusive|Rejected|Superseded` do not block) and no Running/Planned Experiment and `ownerInputRequired` is false, read the newest U3 DecisionRecord for the project with a `proposedChange` not yet used by an attempt-1 PlanChange and call `LearningLoop.propose(changeFromDecision)` (attempt = 1 + consecutive Failed PlanChange count, 1..3; DecisionRecord validation BR7.6 path (a)); attach `proposedPlanChangeId`/`experimentId` to the analysis. If no such DecisionRecord exists, the analysis still records the nearest pattern and proposes no change.
6. Every state/result audit entry names projectId, actor (`owner`/`system`/`worker`), action and safe details; logs use closed safe fields only.

### W4 — Experiment lifecycle

1. When a PlanChange becomes `Applied` (W6), U7 creates exactly one `Experiment` (`Planned`) with `hypothesis` = approved plan change rationale, `gate` = the analysis weakest gate (or `reach` when absent), `baselineValue` = gate value from the proposing WeeklyAnalysis (reach count for `reach`; `gateNumbers.rates.engagement|clicks|sales` for conversion gates; default 0), `targetValue = baselineValue > 0 ? baselineValue * 1.2 : (gate === 'reach' ? 1 : 0.01)`, and immediately transitions `Planned -> Running` with `startedAt=now`.
2. Evaluation happens in a later **`Ready`** weekly analysis (window with facts) when `now >= startedAt + 7 days` (W3 step 5). A `NotEnoughData` week (zero facts in window) does not evaluate or transition a due `Running` Experiment — it stays `Running` until a later `Ready` week. In a `Ready` analysis, compute the experiment gate's `resultValue` using the same type as baseline: reach count for `reach`; matching conversion rate from `gateNumbers.rates` (or 0 when denominator is 0) for `engagement`/`clicks`/`sales`:
   - no usable facts for the gate in that Ready analysis -> `Inconclusive` (terminal); PlanChange moves to terminal `Inconclusive` (freeing the active-plan guard so a later week may propose again); no failure streak increment, no playbook outcome and no pivot;
   - `resultValue >= targetValue` -> `Succeeded`, PlanChange `Succeeded`, supportive Playbook evidence (outcome `Succeeded`) appended and confidence recomputed by the BR7.5 net formula, consecutive failure streak reset to 0;
   - otherwise `Failed` with `failureReason` naming observed vs target, PlanChange `Failed`, negative Playbook evidence (outcome `Failed`) appended and confidence recomputed by BR7.5 net formula, failure streak incremented and BR7.9 pivot/owner-question applies.
3. Owner route `GET /api/learning/experiments` lists project experiments; `GET /api/learning/analyses` lists weekly analyses; all project-scoped.

### W5 — Failure pivot and owner question

1. On a Failed Experiment, compute `streak` = count of consecutive `Failed` PlanChanges for the project since the last `Succeeded` PlanChange or owner answer.
2. **streak < 3:** create the next `PlanChange` deterministically through `propose` with:
   - `scope = nextPivotScope(failed.scope)` where `offer -> format -> angle -> offer` and `niche -> offer` (never auto-niche);
   - `current = failed.proposed`; `proposed` = deterministic pivot text naming `nextPivotScope`, failed scope, weakest gate and that the previous change missed its target (records why);
   - `evidence = { decisionId: failed.evidence.decisionId, observed: "result <resultValue> vs target <targetValue>", expected: "target <targetValue>" }`;
   - `attempt = streak + 1` (2 or 3), created through internal `createPivotPlanChange` / BR7.6 path (b): this may reuse the failed plan's same-project `DecisionRecord` (same `decisionId`) for attempts 2..3 without requiring `decision.proposedChange` to match; the DecisionRecord must still exist in the same project;
   - submit U4 ReviewItem kind `plan_change` (never `niche_change` automatically); state `Proposed`; audit `learning.plan_change` reason `pivot_after_failure`. W3 step 5 continues to treat terminal `Failed`/`Inconclusive` PlanChanges as non-active.
3. **streak >= 3:** do not create a fourth PlanChange/Experiment; set current `WeeklyAnalysis.ownerInputRequired = true`, `ownerQuestion` naming weakest gate and that three changes did not improve it; audit `learning.owner_question` and log; wait for owner.
4. Owner answer route `POST /api/learning/weekly/[analysisId]/answer` (owner session + CSRF) requires non-blank answer <=500 chars; sets `ownerAnswer`, `answeredAt`, `ownerInputRequired=false`; appends audit `learning.owner_answered` without storing the answer in logs; resets the failure streak for the next proposal (next attempt = 1). No automatic change is applied by the answer; the owner/Brain may propose next through C13.

### W6 — PlanChange proposal, approval binding and niche application

1. C13 `LearningLoop.propose(change)` (service `proposePlanChange(db, change, options)`, C13 wrapper returns exactly `{ reviewItemId }`) validates project scope; reads U3 `decisionStore.getDecision(db, projectId, change.evidence.decisionId)` and requires the DecisionRecord exists same-project. Evidence validation has two consistent paths (BR7.6): **(a) initial/Brain/owner proposal** (the DecisionRecord has never been used for an attempt-1 PlanChange in this project) requires `decision.proposedChange` to match `scope/current/proposed/evidence{decisionId,observed,expected}` and `isNicheChange === (scope==='niche')`; **(b) failure-pivot proposal** (internal `createPivotPlanChange`, attempt 2..3 only, after a Failed attempt whose `evidence.decisionId` equals this decisionId) reuses the failed plan's same-project DecisionRecord without requiring `decision.proposedChange` to match, while requiring the record exists same-project. It requires `attempt = 1 + consecutiveFailedPlanChanges` (<=3), no active PlanChange for project (`Proposed|Approved|Applied`; terminal `Succeeded|Failed|Inconclusive|Rejected|Superseded` do not block), and no ownerInputRequired blocking.
2. `propose` generates `planChangeId` and `preview = { proposed, current, scope, evidence: { decisionId, observed, expected } }`, calls U4 `reviewDesk.submitReviewItem(db, projectId, { kind: scope==='niche' ? 'niche_change' : 'plan_change', subjectId: planChangeId, preview, version: 1 }, { actor, now })`; stores `reviewItemId`, `contentHash` (returned/shared `reviewContentHash`), `version`, state `Proposed`, `attempt`; audit `learning.plan_change`; the C13 wrapper returns exactly `{ reviewItemId }` (the owner route may additionally expose `planChangeId`). U7 never calls `approveItem` and never inserts into `review_item`/`approval`.
3. Owner approves or rejects the ReviewItem in U4. `syncPlanChangeApproval(db, ownerId, projectId, planChangeId, { now })` reads `reviewDesk.getReviewItem(db, projectId, planChange.reviewItemId)`, resolves the ReviewItem's Active Approval with `reviewDesk.getApprovalForItem(db, projectId, planChange.reviewItemId)` (additive U4 accessor, returns Active Approval or `null`), and re-verifies it with `reviewDesk.getApproval(db, projectId, resolved.approvalId)`:
   - ReviewItem kind must match scope (`niche_change` for niche, `plan_change` otherwise), `subjectId = planChangeId`, `version`/`contentHash` equal PlanChange; Rejected -> PlanChange `Rejected` (terminal), audit.
   - Approved + resolved Approval `Active` with `itemId = reviewItemId`, exact version/contentHash (and re-verified via `getApproval`) -> store `approvalId = resolved.approvalId`, set `Approved`.
   - If `scope === 'niche'`: call U1 typed port `applyApprovedNicheChange(db, ownerId, projectId, { niche: proposed, planChangeId, approvalId, contentHash }, { now })`; U1 validates owner/project and niche 1..200 chars, updates `projects.niche` + `updatedAt` once (same-niche call idempotent) and appends U1 audit `project.niche_changed` with `{from, to, planChangeId, approvalId, contentHash}`; U7 sets PlanChange `Applied` with `appliedAt` only after U1 returns success. U7 never writes projects directly.
   - Non-niche approved plan: set `Approved` then `Applied` with `appliedAt` (U7 does not edit strategy/content/publication tables; the approved plan is the recorded change others consume).
   - On `Applied`, create one Experiment per W4 (lookup by planChangeId first; idempotent), audit `learning.plan_change`.
4. Owner route `POST /api/learning/plan-changes` creates a proposal via C13 (strict schema); `POST /api/learning/plan-changes/[planChangeId]/sync` owner session + CSRF syncs approval; `GET /api/learning/plan-changes` lists project plan changes. Foreign project/owner 404. U7 never approves or mints Authorization.

### W7 — Autonomy modes

1. U7 reads the project's `autonomyMode` through U1 typed project read (`projectRepo(ownerId).get(projectId)` with the runtime owner resolver for scheduled jobs).
2. `Advisory`: scheduled `learning_weekly_analysis` skips the project; owner-triggered analysis/proposal runs and records recommendations normally. `Assisted`/`Autonomous`: scheduled job may run analysis, evaluate experiments and create proposals/experiments internally without a tap.
3. In every mode, every PlanChange (offer/format/angle/niche) is a U4 ReviewItem and nothing public is applied without U4 Active Approval; U7 never publishes, sells, sends, charges, reserves or approves anything. US13 AC13.1.1–3 and M1 hold in all modes.

### W8 — Owner learning routes and tick

- Owner routes under `/api/learning/*`: `GET /api/learning/metrics`, `GET/POST /api/learning/playbook`, `POST /api/learning/playbook/[entryId]/retire`, `GET /api/learning/analyses`, `POST /api/learning/weekly/run`, `POST /api/learning/weekly/[analysisId]/answer`, `GET/POST /api/learning/plan-changes`, `POST /api/learning/plan-changes/[planChangeId]/sync`, `GET /api/learning/experiments`, `GET /api/learning/ops`. All require owner session + same-origin/CSRF on writes, strict Zod bodies, project ownership via U1 `requireOwnedProject`, 401/403/400/404 as appropriate; no PII/secrets in responses or logs.
- Scheduled job kind `learning_weekly_analysis` runs through the existing U2 job runner via U7-owned dedicated endpoint `POST /api/learning/tick` (X-Tick-Token constant-time compare against TICK_SECRET; missing/bad token HTTP 401 with closed refusal code `TICK_UNAUTHORIZED`; maxDuration 60, bounded batch/time; idempotent by (projectId, weekKey); the existing `/api/tick` route is not modified for U7).

## Typed port signatures (owning contracts; required for implementation)

- **U4 ReviewDesk (owned by U4; C9/C13; `src/foundation/content/reviewDesk.ts`):**
  - `submitReviewItem(db: Db | Tx, projectId: string, input: { kind: "plan_change" | "niche_change"; subjectId: string; preview: { proposed: string; current: string; scope: "offer"|"format"|"angle"|"niche"; evidence: { decisionId: string; observed: string; expected: string } }; version?: number }, options?: { now?: () => Date; logger?: Logger; actor?: "owner" | "system" | "worker" }): Promise<ReviewItem>`
  - `ReviewItem = { itemId: string; projectId: string; kind: "plan_change"|"niche_change"|...; subjectId: string; contentHash: string; version: number; state: "Waiting"|"Approved"|"Rejected"|"Superseded"; preview: Record<string, unknown>; rejectionReason: string | null; held: boolean; createdAt: string; updatedAt: string }`
  - `getReviewItem(db: Db | Tx, projectId: string, itemId: string): Promise<ReviewItem | null>`
  - `getApproval(db: Db | Tx, projectId: string, approvalId: string): Promise<Approval | null>` where `Approval = { approvalId: string; projectId: string; itemId: string; version: number; contentHash: string; approvedAt: string; scheduledAt: string | null; state: "Active"|"Invalidated"; invalidatedAt: string | null }`
  - **Additive typed accessor (to be added to `src/foundation/content/reviewDesk.ts` before implementation, no table writes):** `getApprovalForItem(db: Db | Tx, projectId: string, itemId: string): Promise<Approval | null>` — validates `projectId` scope and UUID `itemId`; selects the `approvals` row for the same project with `itemId = itemId` and `state = 'Active'` ordered by `approvalId` ascending, limit 1; returns the mapped `Approval` or `null` when there is no Active approval; read-only; U4 errors map to `ContentError`. U7 then re-verifies the resolved approval with `getApproval(db, projectId, approval.approvalId)` and checks `itemId`/`version`/`contentHash`.
  - Shared hash: `reviewContentHash(kind: "plan_change"|"niche_change", preview): string` from `src/shared/contracts/v1.ts` (`sha256(kind + ":v1:" + canonicalStringify(preview))`).
  - U7 treats U4 errors as `ContentError` with the U4 `code` (`INVALID_INPUT`, `NOT_FOUND`, etc.); U7 never approves.
- **U3 DecisionStore (owned by U3; `src/foundation/brain/decisionStore.ts`):**
  - `getDecision(db: Db, projectId: string, decisionId: string): Promise<DecisionRecord | null>`
  - `listDecisions(db: Db, projectId: string, options?: { limit?: number }): Promise<DecisionRecord[]>`
  - `DecisionRecord = { decisionId: string; projectId: string; strategyId: string; state: "Open"|"Proposed"|"Decided"|"Withdrawn"; provider: string | null; model: string | null; objective: string; hypothesis: string; evidence: unknown[]; expected: string; actual: string | null; evaluation: string | null; next: string | null; proposedChange: { scope: "offer"|"format"|"angle"|"niche"; isNicheChange: boolean; current: string; proposed: string; evidence: { decisionId: string; observed: string; expected: string } } | null; createdAt: string }`
  - U7 never writes DecisionRecord; U3 errors (`BrainError` with `code`) are mapped to U7 `NOT_FOUND`/`INVALID_INPUT`.
- **U1 ProjectRegistry (owned by U1; additive typed port addendum to be added before implementation in `src/foundation/project/repo.ts` and the shared contract summary):**
  - `applyApprovedNicheChange(db: Db, ownerId: string, projectId: string, input: { niche: string; planChangeId: string; approvalId: string; contentHash: string }, options?: { now?: () => Date }): Promise<{ projectId: string; previousNiche: string; niche: string; changed: boolean; changedAt: string }>`
  - Validation/errors: owner-owned project required (`ProjectNotFound` / `NOT_FOUND`), niche trimmed length 1..200 (`InvalidProjectInput` / `INVALID_INPUT`), non-blank `planChangeId`/`approvalId`/`contentHash` (`InvalidProjectInput` / `INVALID_INPUT`). When current niche differs: update `projects.niche` + `updatedAt` once and append U1 audit `project.niche_changed` with `{ from, to, planChangeId, approvalId, contentHash }`, return `changed:true`; same niche: no update/audit, return `changed:false` and `changedAt` = existing `updatedAt`. U1 does not inspect U4 itself; U7 verifies the exact Active Approval tuple before calling.
  - Existing read: `projectRepo(ownerId,{db?}).get(projectId): Promise<Project | null>` where `Project` includes `autonomyMode: "Advisory"|"Assisted"|"Autonomous"`; U7 uses it for BR7.10 mode gating.
- **C13 LearningLoop (owned by U7):** `propose(change: PlanChange): Promise<{ reviewItemId: string }>` where `PlanChange` input is exactly `{ projectId: string; scope: "offer"|"format"|"angle"|"niche"; current: string; proposed: string; evidence: { decisionId: string; observed: string; expected: string }; attempt: number }`; the C13 wrapper returns exactly `{ reviewItemId }`. U7 errors use the closed `LearningErrorCode` set: core `LearningError` codes `INVALID_INPUT`, `NOT_FOUND`, `CONFLICT` (active PlanChange / duplicate initial DecisionRecord / ownerInputRequired), `INVALID_STATE_TRANSITION`, `OWNER_INPUT_REQUIRED`, plus mapped cross-unit refusal codes `APPROVAL_NOT_ACTIVE`, `APPROVAL_STALE`, `PROJECT_PAUSED` (U4/U1 refusal mapped to U7 code, no state change) and tick auth `TICK_UNAUTHORIZED` (missing/bad `X-Tick-Token`, HTTP 401); `NOT_FOUND` also maps U3 `BrainError`/U4 `ContentError` not-found.

## State machines

### WeeklyAnalysis

```mermaid
stateDiagram-v2
  [*] --> NotEnoughData : zero facts in [windowStart, windowEnd)
  [*] --> Ready : facts in window
  note right of NotEnoughData : same weekKey re-run returns the stored analysis unchanged (no recompute, no transition)
  Ready --> Ready : owner answer stored / failure handled in same row
  note right of Ready : same weekKey re-run returns the stored analysis unchanged
```

### PlanChange

```mermaid
stateDiagram-v2
  [*] --> Proposed : propose -> U4 ReviewItem submitted
  Proposed --> Approved : U4 ReviewItem Approved + Active Approval exact tuple
  Proposed --> Rejected : U4 ReviewItem Rejected
  Proposed --> Superseded : replaced before approval
  Approved --> Applied : non-niche adopted or niche applied via U1 applyApprovedNicheChange
  Applied --> Succeeded : Experiment result >= target
  Applied --> Failed : Experiment result < target
  Applied --> Inconclusive : Experiment Inconclusive (terminal, frees active-plan guard)
  Inconclusive --> [*]
  Succeeded --> [*]
  Failed --> [*]
  Rejected --> [*]
  Superseded --> [*]
```

### Experiment

```mermaid
stateDiagram-v2
  [*] --> Planned : PlanChange Applied creates one Experiment
  Planned --> Running : startedAt set atomically
  Running --> Succeeded : resultValue >= targetValue
  Running --> Failed : resultValue < targetValue
  Running --> Inconclusive : no usable gate data in evaluation week
  Succeeded --> [*]
  Failed --> [*]
  Inconclusive --> [*]
```

### PlaybookEntry

```mermaid
stateDiagram-v2
  [*] --> Active : pattern created/upserted from analysis or outcome
  Active --> Active : evidence appended / confidence recomputed
  Active --> Retired : retire (retiredAt set) - evidence kept forever
  Retired --> [*] : never deleted, never Active again
```

## Derived ER diagram

```mermaid
erDiagram
  Project ||--o{ MetricFact : projects
  Project ||--o{ MetricDailyRollup : aggregates
  Project ||--o{ PlaybookEntry : keeps
  Project ||--o{ WeeklyAnalysis : analyses
  Project ||--o{ PlanChange : proposes
  Project ||--o{ Experiment : measures
  WeeklyAnalysis ||--o| PlanChange : proposed_change (rolling 7d window/weekKey)
  WeeklyAnalysis ||--o{ Experiment : evaluates
  PlanChange ||--o| Experiment : tested_by
  PlaybookEntry ||--o{ WeeklyAnalysis : pattern_named_by
  PlaybookEntry ||--o{ Experiment : evidence_updated_by
  DecisionRecord ||--o{ PlanChange : evidence_source
  ReviewItem ||--o| PlanChange : approval_binding
  Approval ||--o| PlanChange : active_approval
```

Derived notes: `DecisionRecord` and `ReviewItem`/`Approval` are U3/U4-owned records referenced read-only/through typed ports; `Project` is U1-owned and niche is changed only through `applyApprovedNicheChange`.

## Derived rules summary

| Rule | Outcome |
|---|---|---|
| BR7.1 | C7 MetricsPort idempotent project fact + derived daily rollup; honest measured=false; no source-table reads/PII |
| BR7.2 | Daily rollup reconstructible; U7 port wired additively into U3/U5/U6 runtimes |
| BR7.3 | One weekly analysis per project/week; no facts -> "not enough data", no change/experiment; Advisory owner-run only |
| BR7.4 | Deterministic weakest gate from facts + named pattern |
| BR7.5 | Playbook evidence/confidence; retired patterns/evidence kept forever |
| BR7.6 | propose validates DecisionRecord/attempt and submits one U4 ReviewItem; never approves/applies |
| BR7.7 | Approval synced by exact U4 tuple; niche applied only via U1 port; Applied starts one Experiment |
| BR7.8 | Experiment evaluated after 7+ days from facts: Succeeded/Failed/Inconclusive with target formula |
| BR7.9 | On failure change one thing offer->format->angle->offer (never auto-niche), record why; after 3 failures ask owner |
| BR7.10 | Advisory owner-only; Assisted/Autonomous scheduled but every change still U4 ReviewItem; M1 holds |
| BR7.11 | Project isolation/typed ports/no secret/PII logs/no paid call/history preserved |
