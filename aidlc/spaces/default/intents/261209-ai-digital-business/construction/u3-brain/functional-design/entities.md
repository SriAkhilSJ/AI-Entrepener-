# Entities — U3 Brain

The records U3 owns: sourced research, the strategy, the creative brief, and the per-decision record. Every record carries `projectId`.

Sources: `inception/units-generation/unit-of-work.md` (U3 Brain), `inception/requirements-analysis/requirements.md` (FR2, FR4, FR9), `inception/domain-design/components.md` (ResearchDesk, Brain), and contract C8 in `inception/contract-design/contract-summary.md`.

```yaml
entities:
  - name: ResearchReport
    description: One research run for a niche, with every claim sourced and every provider and model that answered the run recorded.
    attributes:
      - {name: reportId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: niche, type: string, required: true}
      - {name: status, type: enum, required: true, values: [Running, Complete, Incomplete, StrategyReady]}
      - {name: provider, type: string, required: false}
      - {name: model, type: string, required: false}
      - {name: contributors, type: array, required: true, shape: "{provider: string, model: string, searches: integer}"}
      - {name: problems, type: array, required: true}
      - {name: demand, type: array, required: true}
      - {name: competitors, type: array, required: true}
      - {name: trends, type: array, required: true}
      - {name: gaps, type: array, required: true}
      - {name: missingSections, type: array, required: true, shape: "problems|demand|competitors|trends|gaps"}
      - {name: failureReason, type: string, required: false}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "every claim carries a Source with url, title and accessedAt; a claim without one is refused"
      - "provider and model are the pair the hub returned for the first successful search call of the run; they are set once and never overwritten by a later call; both are null while the report is Running before any call succeeds"
      - "contributors lists every distinct provider and model pair the hub returned during the run as {provider, model, searches} in first-use order, with the number of search calls that pair served; a pair used by any Source appears here, and no pair is dropped when the hub falls back to a different provider"
      - "each Source carries the provider and model of the call that fetched it"
      - "missingSections names every one of the five sections that is empty; it is empty only when all five sections have sourced claims"
      - "an Incomplete report has at least one missingSections entry and a non-empty failureReason explaining why the run could not complete (for example empty sections after the search plan, search budget exhausted, or provider unavailable); a Running, Complete or StrategyReady report has missingSections [] and failureReason null"
      - "a lower-quality provider is used only with a quality_override"

  - name: Opportunity
    description: An assessed opening the research found.
    attributes:
      - {name: opportunityId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: reportId, type: identifier, required: true}
      - {name: title, type: string, required: true}
      - {name: monetisation, type: string, required: true}
      - {name: evidence, type: array, required: true}

  - name: AffiliateCandidate
    description: A candidate offer with its terms and source; an unknown term is null with a note.
    attributes:
      - {name: candidateId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: reportId, type: identifier, required: true}
      - {name: program, type: string, required: true}
      - {name: commission, type: string, required: false}
      - {name: payoutTerms, type: string, required: false}
      - {name: cookieWindowDays, type: integer, required: false, min: 0}
      - {name: sourceUrl, type: string, required: true}
      - {name: missingNotes, type: map, required: false}
    constraints:
      - "a term the source does not state is null with a note in missingNotes keyed by the field name; it is never invented"
      - "program always has a sourceUrl; the other terms may be null with a note"

  - name: Source
    description: A fetched source behind a claim.
    attributes:
      - {name: sourceId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: reportId, type: identifier, required: true}
      - {name: claimKey, type: string, required: true}
      - {name: url, type: string, required: true}
      - {name: title, type: string, required: true}
      - {name: accessedAt, type: timestamp, required: true}
      - {name: provider, type: string, required: true}
      - {name: model, type: string, required: true}
      - {name: excerpt, type: string, required: false}
      - {name: reverified, type: boolean, required: true}
    constraints:
      - "provider and model are the pair the hub returned for the search call that fetched this source"
      - "a source's provider and model appear in its report's contributors"
      - "reverified is true after a successful read and false when a reread fails; a failed reread keeps the source, its accessedAt and its claim, never drops it"

  - name: Strategy
    description: The chosen direction with at least two alternatives considered, from a complete report.
    attributes:
      - {name: strategyId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: reportId, type: identifier, required: true}
      - {name: niche, type: string, required: true}
      - {name: audience, type: string, required: true}
      - {name: offer, type: map, required: true, fields: "kind: affiliate|own_product|content, proposition: string"}
      - {name: angle, type: string, required: true}
      - {name: alternatives, type: array, required: true, shape: "{title, summary, tradeoff}"}
      - {name: sources, type: array, required: true, shape: "{url, title, accessedAt}"}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "at least two alternatives, each with its trade-off"
      - "offer and sources use the C8 shapes exactly; alternatives is additive"
      - "a strategy with no source is refused; reportId must reference a Complete or StrategyReady report"

  - name: CreativeBrief
    description: The brief U4 builds content from; U3 supplies it from the strategy.
    attributes:
      - {name: briefId, type: identifier, required: true, unique: true}
      - {name: strategyId, type: identifier, required: true}
      - {name: projectId, type: identifier, required: true}
      - {name: format, type: enum, required: true, values: [single_image, carousel, reel]}
      - {name: objective, type: string, required: true}
      - {name: keyMessage, type: string, required: true}
      - {name: callToAction, type: string, required: true}
      - {name: mustInclude, type: array, required: true}
      - {name: mustAvoid, type: array, required: true}
    constraints:
      - "the exact C8 shape; a brief always names its strategyId"

  - name: DecisionRecord
    description: The per-decision record, including the one proposed change as a field.
    attributes:
      - {name: decisionId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: strategyId, type: identifier, required: true}
      - {name: state, type: enum, required: true, values: [Open, Proposed, Decided, Withdrawn]}
      - {name: provider, type: string, required: false}
      - {name: model, type: string, required: false}
      - {name: objective, type: string, required: true}
      - {name: hypothesis, type: string, required: true}
      - {name: evidence, type: array, required: true}
      - {name: expected, type: string, required: true}
      - {name: actual, type: string, required: false}
      - {name: evaluation, type: string, required: false}
      - {name: next, type: string, required: false}
      - {name: proposedChange, type: map, required: false, shape: "{scope: offer|format|angle|niche, isNicheChange: boolean, current: string, proposed: string, evidence: {decisionId, observed, expected}}"}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "holds at most one proposedChange; the shape is exact so U7 can create a PlanChange from it without guessing"
      - "isNicheChange is true exactly when scope is niche; U7 reads both"
      - "a hypothesis is labelled as one; an estimate states assumptions and a range"
```

## Summary

Seven records. `ResearchReport`, `Opportunity`, `AffiliateCandidate` and `Source` make the research auditable, including every provider and model that answered the run and, for an incomplete report, the missing sections and the failure reason; `Strategy` and `CreativeBrief` follow the C8 shapes exactly; `DecisionRecord` is the brain's ledger of what was decided and why, with one proposed change field shaped so U7 can turn it into a `PlanChange` without guessing.
