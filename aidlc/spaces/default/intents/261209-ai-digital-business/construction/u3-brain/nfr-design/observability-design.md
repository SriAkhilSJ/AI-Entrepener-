# Observability Design — U3 Brain

- `research.run` — projectId, niche, sections filled, claims kept, claims dropped, searchCalls, provider, model, durationMs, outcome.
- `research.claim_dropped` — claim hash, reason `NO_SOURCE`.
- `brain.answer` — projectId, grounded true/false, sourcesCited, provider, model, durationMs. Never the prompt or answer body.
- `brain.answer_refused` — the ungrounded sentence label and reason.
- Every model and search call already emits U2's `provider.call` with actual cost; U3's events carry the provider and model so the two join on `operationRef`.

No metrics dashboards beyond `npm run ops -- status` (which shows provider calls and cost) and the audit.
