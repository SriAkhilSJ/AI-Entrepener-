# Observability Requirements — U3 Brain

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR16.1 | Research run event | `research.run` with projectId, niche, sections filled, claims kept and dropped, search calls, provider, model, durationMs | log-shape test |
| NFR16.2 | Answer event | `brain.answer` with projectId, grounded true/false, sources cited, provider, model, durationMs — never the prompt or answer body | log-shape test |
| NFR16.3 | Dropped claims visible | `research.claim_dropped` with the reason (no source) | test |
| NFR16.4 | Grounding refusal visible | `brain.answer_refused` when the check cannot ground an answer, with the offending label | test |
| NFR16.5 | Cost visible | each call's actual cost is recorded by the hub; U3 stores the provider and model on the record and reads the cost from the response for its log line | test |
