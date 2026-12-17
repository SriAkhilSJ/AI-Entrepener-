# Tech Stack Decisions — U3 Brain

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| NFR14.1 | All search and model calls through U2's `ProviderHub.complete` | calling provider SDKs directly | the hub owns the reservation, selection, quality rule and cost record (C4) |
| NFR14.2 | Store claims as structured JSON arrays with a Source table | prose blobs | lets the grounding check verify every claim against a source |
| NFR14.3 | The grounding check is a pure function over the answer + sources + metrics | a second model call to check | deterministic, cheap, testable |
| NFR14.4 | Metrics via U2's `MetricsPort` port only | reading `insight_snapshot` or sales tables directly | cross-unit table reads are forbidden |
| NFR14.5 | No vector database in version one | embeddings store | a niche's research fits in a few reports; an extra service would cost money |

Constraints stand: no paid service, no recurring fee, free tier only.
