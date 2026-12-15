# Infrastructure Specification — U4 Content

Derived from `nfr-design/performance-design.md`, `security-design.md`, `scalability-design.md`, `reliability-design.md`, `observability-design.md`, `logical-components.md`, `functional-design/functional-spec.md`, `inception/domain-design/components.md` (ContentStudio, ReviewDesk) and `inception/contract-design/contract-summary.md` (C6, C8, C9, C10).

## What U4 adds to the deployment

- **No new service, host or storage.** U4 runs inside the same Next.js deployable on the free host, against the same Postgres/PGlite.
- **One additive migration** `drizzle/0009_u4_content.sql` for seven tables: `content_plan`, `content_item`, `render_job`, `content_evaluation`, `review_item`, `approval`, `authorization`, with the indexes named in performance-design and partial unique active approval `(item_id, version, content_hash) WHERE state='Active'`.
- **Async rendering** uses U2's Job runner (`kind = content_render`) with lease/retry; a request returns 202 with job id, and the render runs through the local built-in renderer or Canva when entitled. No browser, no external queue, no paid render service.
- **Renderer dependencies:** `h264-mp4-encoder` (free npm package, bundled WASM H.264/MP4 encoder, no outbound call) is added to encode the local Reel as MP4/AVC (`video/mp4`); Node's built-in zlib encodes PNG slides. GIF is not accepted as a reel.
- **Media** is stored only through U2 MediaStore (C6) under `projects/<projectId>/...`; MediaObject contentType is `video/mp4` for reel and `image/png` for image/carousel slides.
- **Environment:** none new. Canva/Gemini/model evaluation keys stay in U1 secret store and are used only through U2 ProviderHub; no Canva subscription is required.
- **Hooks:** U4 exposes `onProjectPaused(projectId)` / `onProjectResumed(projectId)` for the U1 lifecycle handler; pause/resume idempotent.

## Failure and recovery

- Render failure records `failureReason`, leaves item Draft, retries via the U2 job once; no review item created. A stale Running render job is reclaimed by U2 runner lease expiry; a second failure stays Failed with reason.
- Evaluation provider outage surfaces as ProviderHub error; item stays Draft, no approval item; retry is the next run.
- A crash mid-approve/edit transaction rolls back on Postgres; no partial version/hash/approval state is visible.
- Database outage returns `StoreUnavailable`; nothing partial written.
- Paused project: hook failure is retried by next lifecycle read; publish authorization also checks lifecycle Paused as defence in depth.

## Cost

No paid service. Optional Canva requires existing owner subscription (not required); Gemini Omni/evaluation calls go through U2 Ledger caps and quality selection; local renderer costs zero.
