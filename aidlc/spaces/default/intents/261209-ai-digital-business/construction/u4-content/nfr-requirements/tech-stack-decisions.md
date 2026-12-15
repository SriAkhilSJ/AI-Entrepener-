# Tech Stack Decisions — U4 Content

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| NFR20.1 | Model, evaluation, Canva and Gemini calls only through U2's ProviderHub | calling providers directly | reservation, quality selection and cost record stay in one gate (C4) |
| NFR20.2 | Media output only through U2's MediaStore (C6) | local filesystem or data URLs | project-scoped keys and retention; another project's media is NotFound |
| NFR20.3 | Local renderer is a built-in deterministic TypeScript renderer producing real PNG media (zlib PNG encoder) for images/carousels and a real Reel-compatible MP4 video (H.264/AVC via the free bundled WASM package `h264-mp4-encoder`, `video/mp4`) for reels; no outbound call; an animated GIF is never labelled as a reel | Canva-only; paid render API; GIF as reel | FR5.3/AT38 guarantee; actual Reel format; no extra service or recurring fee |
| NFR20.4 | Canonical hashing lives in one shared module matching C9/C10 exactly: sorted keys at every level, media sorted by order, optional fields omitted when absent, explicit U4 `single_image -> image` mapping, all C10 fields incl. altText/firstComment/locationId when present, publish:v1/dm:v1/refund prefixes | per-module JSON.stringify; passing `single_image` directly | U5/U6 must recompute identical bytes and hash; drift publishes stale content |
| NFR20.5 | Storage in the same Postgres via Drizzle; tests on PGlite; no vector/search service for U4 | separate queue/object store | free tier, one deployable |

Constraints stand: no paid service, no recurring fee, local renderer always available.
