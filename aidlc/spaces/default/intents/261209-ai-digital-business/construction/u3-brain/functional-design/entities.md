# Entities — U3 Brain

The records U3 owns: sourced research, the strategy, and the per-decision record. Every record carries `projectId`.

Sources: `inception/units-generation/unit-of-work.md` (U3 Brain), `inception/requirements-analysis/requirements.md` (FR2, FR4, FR9), `inception/domain-design/components.md` (ResearchDesk, Brain), and contract C8 in `inception/contract-design/contract-summary.md`.

```yaml
entities:
  - name: ResearchReport
    description: One research run for a niche, with every claim sourced.
    attributes:
      - {name: reportId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: niche, type: string, required: true}
      - {name: problems, type: array, required: true}
      - {name: demand, type: array, required: true}
      - {name: competitors, type: array, required: true}
      - {name: trends, type: array, required: true}
      - {name: gaps, type: array, required: true}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "every claim carries a Source with url, title and accessedAt; a claim without one is refused"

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
    description: A candidate offer with its terms and source.
    attributes:
      - {name: candidateId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: program, type: string, required: true}
      - {name: commission, type: string, required: true}
      - {name: payoutTerms, type: string, required: true}
      - {name: cookieWindowDays, type: integer, required: true, min: 0}
      - {name: sourceUrl, type: string, required: true}
    constraints:
      - "every field is sourced; an unknown term is null with a note, never invented"

  - name: Source
    description: A fetched source behind a claim.
    attributes:
      - {name: sourceId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: url, type: string, required: true}
      - {name: title, type: string, required: true}
      - {name: accessedAt, type: timestamp, required: true}
      - {name: excerpt, type: string, required: false}

  - name: Strategy
    description: The chosen direction with at least two alternatives considered.
    attributes:
      - {name: strategyId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: niche, type: string, required: true}
      - {name: audience, type: string, required: true}
      - {name: offer, type: map, required: true}
      - {name: angle, type: string, required: true}
      - {name: alternatives, type: array, required: true}
      - {name: sources, type: array, required: true}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "at least two alternatives, each with its trade-off"
      - "a strategy with no source is refused"

  - name: DecisionRecord
    description: The per-decision record, including the one proposed change as a field.
    attributes:
      - {name: decisionId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: objective, type: string, required: true}
      - {name: hypothesis, type: string, required: true}
      - {name: evidence, type: array, required: true}
      - {name: expected, type: string, required: true}
      - {name: actual, type: string, required: false}
      - {name: evaluation, type: string, required: false}
      - {name: next, type: string, required: false}
      - {name: proposedChange, type: map, required: false}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "holds at most one proposedChange; U7 reads it to create a PlanChange; U3 never writes a PlanChange"
      - "a hypothesis is labelled as one; an estimate states assumptions and a range"
```

## Summary

Six records. `ResearchReport`, `Opportunity`, `AffiliateCandidate` and `Source` make the research auditable; `Strategy` carries the alternatives; `DecisionRecord` is the brain's ledger of what was decided and why, with a single proposed change field that U7 turns into a real plan change.
