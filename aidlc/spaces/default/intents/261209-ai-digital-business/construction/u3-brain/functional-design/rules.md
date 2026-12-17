# Business Rules — U3 Brain

```yaml
rules:
  - id: BR3.1
    statement: Every research claim carries a fetched source.
    category: validation
    applies_to: ResearchReport, Opportunity, AffiliateCandidate, Strategy
    trigger: presenting any claim
    logic: IF a claim has no Source with url, title and accessedAt THEN omit it and never present it as fact
    violation: the claim is refused at write time
    source: FR4.1

  - id: BR3.2
    statement: Research covers problems, demand, competitors, trends and gaps.
    category: constraint
    applies_to: ResearchReport
    trigger: a research run for a niche
    logic: IF any of the five sections is empty or the run stops early with a section unfilled THEN the report is marked Incomplete with missingSections listing every empty section and a non-empty failureReason explaining why the run could not complete (for example empty sections after the search plan, search budget exhausted, or provider unavailable); the run reports what was missing rather than filling it; a Complete or StrategyReady report has missingSections [] and failureReason null
    violation: an incomplete report is never used for a strategy
    source: FR4.1

  - id: BR3.3
    statement: Affiliate candidates are scored on terms, not vibes.
    category: calculation
    applies_to: AffiliateCandidate
    trigger: candidate evaluation
    logic: IF commission, payout terms, cookie window and source are present THEN it is comparable; a missing term is null with a note, never invented
    violation: an invented term is refused
    source: FR4.2

  - id: BR3.4
    statement: Every search and model call goes through ProviderHub with the matching capability.
    category: policy
    applies_to: ResearchDesk, Brain
    trigger: a research query, strategy generation or answer generation
    logic: IF a call is needed THEN call ProviderHub.complete with capability search or reasoning and an operationRef; the hub owns provider selection, the reservation and any ordered fallback; if the configured next provider scores lower it is used only under a quality_override; the provider and model the hub returns are stored on each Source for the call that fetched it and on the DecisionRecord; on the ResearchReport, provider and model are the pair from the first successful search call, set once and never overwritten, and contributors records every distinct provider and model pair the run used with its search count in first-use order
    violation: no search or model call bypasses the hub, and no unrecorded provider answers
    source: FR4.4

  - id: BR3.5
    statement: The strategy names at least two alternatives.
    category: constraint
    applies_to: Strategy
    trigger: strategy creation
    logic: IF fewer than two alternatives are present THEN refuse the strategy
    violation: no strategy without the comparison
    source: FR4.4

  - id: BR3.6
    statement: A measured fact cites its source or number; an estimate shows assumptions and range; a hypothesis is labelled.
    category: policy
    applies_to: Brain answers, DecisionRecord
    trigger: any answer or record
    logic: IF the claim uses a measured fact THEN cite it; IF an estimate THEN state assumptions and a range; IF a hypothesis THEN label it and never present a creative idea as fact
    violation: an unlabelled claim is refused
    source: FR2.1

  - id: BR3.7
    statement: No measured data means "not measured yet", never a number.
    category: policy
    applies_to: Brain answers
    trigger: a question that needs metrics
    logic: IF the port returns measured=false THEN say "not measured yet" and explain what would make it measurable
    violation: the answer never fabricates a figure
    source: FR2.4

  - id: BR3.8
    statement: A DecisionRecord holds at most one proposed change.
    category: constraint
    applies_to: DecisionRecord
    trigger: writing a decision
    logic: IF a second proposedChange is supplied THEN refuse; U7 reads the single proposal to create a PlanChange
    violation: no double proposals
    source: FR2.3

  - id: BR3.9
    statement: A niche change is proposed, never applied, by U3.
    category: authorization
    applies_to: DecisionRecord
    trigger: the brain proposes a niche change
    logic: IF the proposed change is a niche change THEN it is a proposal only, carried in DecisionRecord.proposedChange with isNicheChange true; U7 turns it into a niche_change review item for the owner; after the owner approves, u1-foundation (the Project record's owner) applies the niche. U3 never writes the project niche and never writes a PlanChange
    violation: a niche never changes here
    source: FR1.1

  - id: BR3.10
    statement: A decision records expected before actual, and is evaluated after.
    category: policy
    applies_to: DecisionRecord
    trigger: outcome observed
    logic: IF the outcome is recorded THEN fill actual and evaluation; expected already exists and is never rewritten
    violation: an outcome without a stated expectation is refused
    source: FR2.2
```

## Summary

| Rule | In one line | Source |
|---|---|---|
| BR3.1 | No source, no claim | FR4.1 |
| BR3.2 | Five research sections or incomplete | FR4.1 |
| BR3.3 | Candidate terms sourced, never invented | FR4.2 |
| BR3.4 | Search through the provider interface | FR4.4 |
| BR3.5 | Two alternatives minimum | FR4.4 |
| BR3.6 | Cite facts, range estimates, label hypotheses | FR2.1 |
| BR3.7 | Not measured yet, not zero | FR2.4 |
| BR3.8 | One proposed change per decision | FR2.3 |
| BR3.9 | Niche proposed, never applied | FR1.1 |
| BR3.10 | Expected before actual | FR2.2 |
