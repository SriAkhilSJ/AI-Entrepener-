# Tech Stack Decisions — U4 Content

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| NFR20.1 | Model, evaluation, Canva and Gemini calls only through U2's ProviderHub | calling providers directly | reservation, quality selection and cost record stay in one gate (C4) |
| NFR20.2 | Media output only through U2's MediaStore (C6) | local filesystem or data URLs | project-scoped keys and retention; another project's media is NotFound |
| NFR20.3 | Local renderer is a built-in deterministic TypeScript renderer producing PNG slides and rendered video/animated media for reels; no outbound call | Canva-only; paid render API | FR5.3/AT38 guarantee; no extra service or recurring fee |
| NFR20.4 | Canonical hashing lives in one shared module matching C9/C10 exactly (sorted keys, media by order, publish:v1/dm:v1/refund prefixes) | per-module JSON.stringify | U5/U6 must recompute the identical hash; drift publishes stale content |
| NFR20.5 | Storage in the same Postgres via Drizzle; tests on PGlite; no vector/search service for U4 | separate queue/object store | free tier, one deployable |

Constraints stand: no paid service, no recurring fee, local renderer always available.
