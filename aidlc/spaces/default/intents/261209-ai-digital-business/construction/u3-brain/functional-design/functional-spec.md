# Functional Specification — U3 Brain

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic.

Stories implemented here: **US1.1** (the initial research and challenge of a niche), **US4.1** (ask the Brain), **US6.1** (research the market).

## Workflows

### W1 — Research a niche

1. A run asks ResearchDesk for a niche.
2. Research queries the search provider (primary SearXNG, supplementary DuckDuckGo) and records each `Source`.
3. It builds the five sections (problems, demand, competitors, trends, gaps); any claim without a source is dropped (BR3.1).
4. Affiliate candidates are collected with commission, payout terms, cookie window and source (BR3.3).
5. If a section is empty the report is marked incomplete (BR3.2).
6. The report is stored and returned.

### W2 — Write the strategy

1. From a complete report, the Brain proposes at least two alternatives with trade-offs.
2. It selects one, records the offer, audience, angle and its sources.
3. The `Strategy` is stored; U4 reads it for briefs (C8).

### W3 — Ask the Brain

1. The owner asks a question about a project.
2. The Brain reads `Strategy`, reports and — through `MetricsPort` — measured figures.
3. Measured facts cite their source or number; estimates show assumptions and a range; hypotheses are labelled (BR3.6).
4. If the port says `measured=false`, the answer says "not measured yet" (BR3.7).
5. The answer is returned with its sources.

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
  Running --> Incomplete : a section is empty
  Complete --> StrategyReady : strategy written
```

### Decision record

```mermaid
stateDiagram-v2
  [*] --> Open
  Open --> Proposed : one proposedChange attached
  Open --> Decided : actual and evaluation recorded
  Proposed --> Decided : actual and evaluation recorded
```

## Derived ER diagram

```mermaid
erDiagram
  ResearchReport ||--o{ Opportunity : finds
  ResearchReport ||--o{ AffiliateCandidate : suggests
  ResearchReport ||--o{ Source : cites
  ResearchReport ||--o| Strategy : leads_to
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

- Research returns nothing for a niche: the report is incomplete and the Brain says so; no strategy is written.
- A source URL is unreachable at reread: the claim keeps its `accessedAt` and is marked as not re-verified, never silently dropped.
- The owner asks about a project with no metrics: "not measured yet", with the missing-first-step hint.
- A DecisionRecord with two proposed changes: refused.
