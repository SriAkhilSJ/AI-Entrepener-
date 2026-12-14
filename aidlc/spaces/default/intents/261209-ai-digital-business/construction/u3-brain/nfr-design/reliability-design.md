# Reliability Design — U3 Brain

Derived from `nfr-requirements/reliability-requirements.md`.

## Research integrity (NFR13.1, NFR13.4)

1. Every claim object is `{text, sources: Source[]}`. A claim with an empty `sources` array is dropped before storage and counted (`droppedClaims`), and a `research.claim_dropped` event is written.
2. After the sections are built: if any of the five is empty, `status = Incomplete` and `missingSections` lists them; a strategy can only be built from `Complete`/`StrategyReady`.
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

- `ProviderHub.complete` returns `provider` and `model`; ResearchDesk stores them on the report and each source, the Brain on the decision record.
