# Unit Test Instructions — u3-brain

Test-after, per the Testing Contract. The grounding check and the injection guard are pure functions and get the densest tests; research and answer paths run against the real in-process database with a stubbed hub and a stubbed metrics port.

## How to run

```
npx vitest run tests/brain tests/api/u3-brain.test.ts
```

## What must be tested

- Grounding: measured figure passes, unsourced number fails, sourced fact passes, estimate range passes, unlabelled hypothesis fails, refusal with `UNGROUNDED_ANSWER`, not-measured and metrics-failure paths.
- Injection: directive text in a fetched page is stripped and never a command; a model-invented URL is never fetched.
- Research: unsourced claims dropped and audited; ≤ 8 search calls; reread failure marks reverified false.
- Incomplete report: status Incomplete persists missingSections naming exactly the empty sections and a non-empty failureReason (empty section, budget exhausted, every search failed), reading the report back returns both, strategy creation from it is refused, and a Complete report has missingSections [] and failureReason null.
- Multi-provider run: a stub answering with provider/model pair A then pair B leaves report.provider/model as pair A (never overwritten), lists both pairs in report.contributors with exact search counts in first-use order, keeps each Source's pair of its own call, and reads both contributors back. A direct SQL UPDATE that changes or clears provider/model after the first set is rejected by the database trigger; a repository overwrite is refused.
- Strategy: incomplete report refused; < 2 alternatives refused; brief names its strategy.
- Ask: cites sources; reads at most 3 reports; records provider/model.
- Decision: one proposed change; niche is a proposal only; no module writes the project niche.
- Isolation and routes: another project NotFound; no session refused.

The 80% floor is measured on the full suite by the checkpoint command.
