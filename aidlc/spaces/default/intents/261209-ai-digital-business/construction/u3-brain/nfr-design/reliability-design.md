# Reliability Design — U3 Brain

Derived from `nfr-requirements/reliability-requirements.md`.

## Research integrity (NFR13.1, NFR13.4)

1. Every claim object is `{text, sources: Source[]}`. A claim with an empty `sources` array is dropped before storage and counted (`droppedClaims`), and a `research.claim_dropped` event is written.
2. After the sections are built: if any of the five is empty, or the search budget stops the run before all five have sourced claims, `status = Incomplete`, `missingSections` lists every empty section, and a non-empty `failureReason` explains why (empty sections after the search plan, budget exhausted, or provider unavailable); a strategy can only be built from `Complete`/`StrategyReady`. A `Complete` or `StrategyReady` report has `missingSections = []` and `failureReason = null`; a report is never left `Running` after the run ends.
3. A source that cannot be re-read keeps its `accessedAt` and is marked `reverified: false`; it is not dropped.

## Grounding (NFR13.2, NFR13.3)

The grounding check is a pure function `checkGrounding(answer, sources, metrics)`:

- every numeric token must come from `metrics` (measured) or be inside a sentence that carries a source id or the word "estimate" plus a range;
- a sentence with a hypothesis word ("maybe", "could", "imagine") is accepted only when it is labelled as a hypothesis;
- if a sentence fails and can be rewritten safely it is rewritten; if not, the answer is refused with `UNGROUNDED_ANSWER` and `brain.answer_refused` is written;
- `metrics.measured === false` or a thrown metrics error replaces any figure with "not measured yet" / "metrics are temporarily unavailable"; a number is never invented.

## Decision record (NFR13.5, NFR13.6)

- One `proposedChange` per row: a second update with one is refused.
- U3 has no write path to the project niche (no import of the project repo); a code-scan test asserts the module graph.

## Provider evidence (NFR13.7)

- `ProviderHub.complete` returns `provider` and `model`; ResearchDesk stores the call's pair on each Source it fetched, records the first successful call's pair once on the report (`provider`/`model`) and never overwrites it, and accumulates every distinct pair with its search count in `report.contributors` in first-use order; the Brain stores the call's pair on the decision record.
