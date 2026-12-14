# Functional Specification — U3 Brain

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic.

Stories implemented here: **US1.1** (the initial research and challenge of a niche), **US4.1** (ask the Brain), **US6.1** (research the market).

## Workflows

### W1 — Research a niche

1. A run creates a `ResearchReport` in `Running` with `provider` and `model` null, `contributors` empty, `missingSections` empty and `failureReason` null, and asks ResearchDesk for a niche.
2. Every search is a `ProviderHub.complete` call with capability `search` and an `operationRef`; the hub selects the provider (configured order, quality rule), reserves and settles. The provider and model it returns are stored on each `Source` for the call that fetched it. On the report, `provider` and `model` are the pair from the first successful search call, set once and never overwritten; `contributors` records every distinct provider and model pair the hub returned during the run with the number of search calls it served, in first-use order (BR3.4).
3. Research builds the five sections (problems, demand, competitors, trends, gaps); any claim without a source is dropped (BR3.1).
4. Affiliate candidates are collected with commission, payout terms, cookie window and source; an unknown term is null with a note (BR3.3).
5. If a section is empty, or the search budget ends the run before all five sections have sourced claims, the report moves to `Incomplete` with `missingSections` naming every empty section and a non-empty `failureReason` explaining why the run could not complete (BR3.2); otherwise `Complete` with `missingSections` empty and `failureReason` null. A run where every search fails ends `Incomplete` with all five sections missing and the provider failure as the reason; a report is never left `Running` after the run ends.
6. The report is stored and returned; no report-level provider or model is overwritten by a later search call.

### W2 — Write the strategy and the brief

1. From a `Complete` report, a `ProviderHub.complete` call with capability `reasoning` proposes at least two alternatives with trade-offs.
2. The Brain selects one, records the offer (C8 shape), audience, angle and its sources; the `Strategy` is stored with `reportId`, and the report moves to `StrategyReady`.
3. U3 builds the `CreativeBrief` from the strategy in the exact C8 shape; U4 reads it (C8).

### W3 — Ask the Brain

1. The owner asks a question about a project.
2. The Brain reads `Strategy`, reports and — through `MetricsPort.readMetrics` with a default rolling 7-day range — measured figures.
3. A `ProviderHub.complete` call with capability `reasoning` drafts the answer (BR3.4).
4. **Grounding check before return:** every measured fact must carry its source or number, every estimate its assumptions and range, every hypothesis its label; an unlabelled claim is rewritten or dropped and the answer is refused if it cannot be grounded (BR3.6).
5. If the port answers `measured=false`, the answer says "not measured yet" (BR3.7); if the port call fails or times out, the answer says the metrics are temporarily unavailable and is not presented as measured.
6. The answer is returned with its sources; the provider and model are recorded on the `DecisionRecord` when the answer produces one.

### W4 — Record a decision

1. A decision is opened with objective, hypothesis, evidence and expected outcome.
2. It may carry **one** `proposedChange` (BR3.8). A niche change is a proposal only (BR3.9).
3. When the outcome is known, actual and evaluation are filled; expected is not rewritten (BR3.10).
4. U7 reads the decision record; U3 never writes a `PlanChange`.

## State machines

### Research report

```mermaid
stateDiagram-v2
  [*] --> Running
  Running --> Complete : all five sections with sources
  Running --> Incomplete : a section is empty or the run stops early - missingSections and failureReason set
  Complete --> StrategyReady : strategy written
  Incomplete --> [*] : terminal - a new run starts a new report
```

### Decision record

```mermaid
stateDiagram-v2
  [*] --> Open
  Open --> Proposed : one proposedChange attached
  Open --> Decided : actual and evaluation recorded
  Proposed --> Decided : actual and evaluation recorded
  Proposed --> Withdrawn : proposal abandoned or rejected (no change applied)
  Withdrawn --> [*] : terminal
  Decided --> [*] : terminal - a later decision is a new record
```

## Derived ER diagram

```mermaid
erDiagram
  ResearchReport ||--o{ Opportunity : finds
  ResearchReport ||--o{ AffiliateCandidate : suggests
  ResearchReport ||--o{ Source : cites
  ResearchReport ||--o| Strategy : leads_to
  Strategy ||--o| CreativeBrief : briefs
  Strategy ||--o{ DecisionRecord : informs
```

## Derived rules summary

| Rule | Outcome |
|---|---|
| BR3.1 | no source, no claim |
| BR3.2 | five sections or incomplete |
| BR3.3 | sourced terms, never invented |
| BR3.4 | search via provider interface |
| BR3.5 | two alternatives minimum |
| BR3.6 | cite, range, label |
| BR3.7 | not measured yet, not zero |
| BR3.8 | one proposed change |
| BR3.9 | niche proposed, never applied |
| BR3.10 | expected before actual |

## Edge cases

- Research returns nothing for a niche, or stops before all five sections are filled: the report is incomplete, `missingSections` names every empty section, `failureReason` explains why, the Brain says so, and no strategy is written.
- A research run uses more than one provider or model: each `Source` keeps its own pair, `contributors` lists every pair with its search count, and the report-level `provider` and `model` remain the first successful pair rather than the last one.
- A source URL is unreachable at reread: the claim keeps its `accessedAt` and is marked as not re-verified, never silently dropped.
- The owner asks about a project with no metrics: "not measured yet", with the missing-first-step hint.
- A DecisionRecord with two proposed changes: refused.
