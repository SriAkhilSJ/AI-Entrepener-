# Reliability Requirements — U3 Brain

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR13.1 | No unsourced claim | a claim without a Source is dropped before storage; the report counts what was dropped | test with a stub returning one unsourced claim |
| NFR13.2 | No ungrounded answer | the grounding check refuses or rewrites any unlabelled figure, estimate or hypothesis before return | answer test with a planted unlabelled number |
| NFR13.3 | Not measured is not zero | `measured=false` and a failed metrics call both answer "not measured yet" / "temporarily unavailable", never a number | failure-path test |
| NFR13.4 | Partial research is honest | if a section is empty or the search budget ends the run before all five are filled, the report is `Incomplete`, `missingSections` names every empty section, and `failureReason` explains why; no strategy is built from it | incomplete-search test |
| NFR13.5 | One proposed change | a DecisionRecord refuses a second proposedChange | constraint test |
| NFR13.6 | Niche never written by U3 | U3 has no code path that updates the project niche | code scan plus test |
| NFR13.7 | Provider recorded | every report, source and decision that used a model carries the provider and model the hub returned: each source its call's pair, the report the first successful call's pair plus every contributor with its search count, the decision the pair of the call that produced it; a later call never overwrites the report-level pair | multi-provider hub-stub test |
| NFR13.8 | A source that cannot be re-read | the claim keeps its `accessedAt` and is marked not re-verified, not silently dropped | reread-failure test |
