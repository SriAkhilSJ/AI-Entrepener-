# Unit Test Instructions — u4-content

Test-after, per the Testing Contract. Pure hash/validation and the local renderer get dense unit tests; content/review/authorization paths run against the real in-process database (PGlite) with ProviderHub, Canva and renderer seams stubbed. No live provider, Canva, Instagram or payment call is made.

## How to run

```
npx vitest run tests/content tests/api/u4-content.test.ts
```

## What must be tested

- Canonical hashing: C10 publish hash with sorted keys at every level and media sorted by order; explicit `single_image -> image` mapping; all C10 fields incl. altText, firstComment, locationId when present and absent optionals omitted; fixed hard-coded cross-unit compatibility hash vector; DM hash `dm:v1`; refund hash `refund:<saleId>:<amountMinor>`; deterministic repeated calls; 100 KB payload timing.
- Schema/constraints: seven U4 tables, indexes, CHECKs, partial unique active Approval, invalid states refused.
- Content repo: plan/objective, three format rules (image 1, carousel 2+ ordered, reel rendered video), affiliate disclosure line 1, edit version+hash, project isolation, render job transitions, evaluation five criteria.
- Local renderer/fallback: PNG signature and real bytes for image/carousel slides; reel is a real Reel-compatible MP4 (`video/mp4`, H.264/AVC `avc1`, 1080x1920 vertical frames) with tests parsing MP4 boxes and metadata; GIF or script/URL for reel is rejected; Canva preferred when healthy; Canva disabled/failing falls back to local producing reel and carousel (AT38); Gemini only with budget approval; failed render leaves Draft and no review item; media stored via MediaStore scoped (contentType `video/mp4` for reel).
- Evaluation gate: one reasoning hub call, provider/model/cost logged; missing criterion/below threshold refused with reasons; item stays Draft; stale evaluation not accepted; edit needs new evaluation.
- ReviewDesk: submit requires passed evaluation + disclosure + complete preview; approve exact current version/hash; stale refused; edit increments version, recomputes hash, invalidates approval, returns Waiting; reject needs one-line reason and redraft reads it; DM response approval and edit invalidation; paused project holds waiting/approved-unscheduled, approvals/authorizations refused, resume returns to Waiting; cross-project owner queue with cursor pagination and isolation; preview size cap.
- Authorization: authorize only from Approved current item; APPROVAL_STALE, APPROVAL_SCOPE_MISMATCH, APPROVAL_NOT_ACTIVE, PROJECT_PAUSED; refund hash recomputed; amount equality; expiresAt 15 min; consume revalidates exact tuple + Approval Active + item Approved same version/hash + project not Paused transactionally; stale-after-edit and stale-after-pause authorizations refused with consumedAt null; real concurrent consume allows exactly one; consumed/expired refused; **global lock order** lifecycle_state -> content_item -> review_item -> approval -> authorization applied to approve/edit/reject/submit/authorize/consume/pause-resume; **edit-racing-consume concurrency test** (deterministic lock-held race and unordered Promise.all race) asserting no deadlock and no stale authorization consumed; simulated retry revalidates from scratch; audit/logs.
- Routes/runtime: no session 401, cross-origin 403, unknown fields 400, other owner/project 404; full plan -> item -> render -> evaluate -> submit -> queue -> approve -> authorize flow; logger events research?
- NFR verification: timing targets, scalability fixtures (1,000 items, 30 calendar/50 pillars, 50/page cursor, 100 versions, preview 200 KB), module-graph no public action, media isolation, XSS caption escaped, planted-key/payload-free logs for every event/refusal.

The 80% floor is measured on the full suite by the checkpoint command.
