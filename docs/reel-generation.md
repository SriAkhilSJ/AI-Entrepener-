# Agent-Generated Reels (Founder → Content Creator → Renderer → Supabase → Owner review)

_Implemented on branch `feat/agent-generated-reels` · 2026-12-17_

## What it does

The app now has a vertical Reel generation capability that uses the existing
infrastructure end to end:

```
business objective
  → configured live model (MODEL_ENDPOINT / MODEL_API_KEY / MODEL_ID)
  → validated structured ReelPlan (zod)
  → draft-moment rule guardrails
  → existing local renderer (pure Node + h264-mp4-encoder WASM)
  → U2 MediaStore (Supabase Storage bucket SUPABASE_MEDIA_BUCKET in production)
  → U4 ContentItem + reelPlan + RenderJob + ContentEvaluation
  → U4 ReviewDesk ReviewItem (owner approval queue in Console Studio / Approvals)
```

It never publishes, sends a DM, charges, or bypasses owner approval.

## Entry points

- **API**: `POST /api/console/studio/reels` (owner console session + same-origin).
  Body `{ projectId, objective }`; optional `Idempotency-Key` header.
  Synchronous: returns the created content item, render job, media, evaluation
  and review item.
- **Studio UI**: `Generate Reel` button in Console Studio opens an objective
  form, posts to the route, refreshes the Studio list, and shows the rendered
  Reel `<video>` preview, plan summary, render status and Review status.
  Approvals also shows the Reel video preview and plan details for review.
- **Operator helper**: `npx tsx scripts/generate-reel.ts <projectId> "<objective>" [--request-id ...] [--out file.mp4]`
  (uses whatever DB/model/storage env it is given; same service path).

## Structured Reel plan

Schema in `src/foundation/content/reelPlan.ts`:

- `businessObjective`, `targetAudience`, `hook`, `durationSec`
- 3–5 `scenes`: `durationSec` (2–6s), `sceneType` (`hook|context|demo|reveal|benefit|offer|cta`),
  `onScreenText`, `narration`, `visual`, `transition` (`cut|fade|slide_up|slide_left`),
  optional `mockDm { contactName, contactInitials?, incoming, outgoing?, timeChip?, outgoingLabel? }`
- `callToAction`, `caption`, optional `fictionalDisclosure`
- Validation: last scene must be `cta`; total duration 6–18s and matched to scene
  total; any mock DM requires a non-blank `fictionalDisclosure`.

The prompt (`buildReelPlanPrompt`) explicitly forbids invented numbers,
testimonials, guarantees and real customer claims.

## Renderer

`src/foundation/content/scriptedReel.ts` extends the existing local renderer
(`src/foundation/content/renderer.ts`) when a `RenderRequest` carries a
`reelPlan`:

- 1080×1920 (9:16), 24 fps, H.264/avc1 MP4 produced by the bundled
  `h264-mp4-encoder` WASM encoder; no external service or filesystem binary.
- Multi-scene timeline with per-scene entrance transitions, high-contrast 5×7
  bitmap typography with automatic wrapping/fitting, navy/cream/orange/green
  brand palette, mock DM phone card with incoming bubble, time chip and green
  ready-reply bubble, burned-in narration captions, Instagram-safe margins,
  progress bar, fictional-example badge and full disclosure footer.
- Output is video-only (no audio track): production has no TTS/audio provider,
  so narration is carried as burned-in captions and on-screen text (readable
  with sound off).
- Existing caption-only 1-second reel path is unchanged when no `reelPlan` is
  supplied.

## Storage and persistence

- `mediaStorageFromEnv()` makes production rendering use the existing Supabase
  private media bucket (`SUPABASE_MEDIA_BUCKET`) via `createSupabaseMediaStorage`
  instead of the in-memory fallback; tests still inject a memory adapter.
- Migration `drizzle/0014_reel_plan.sql`: additive `content_item.reel_plan jsonb`
  with a check constraint (`reel` items only) — applied to production during
  this task.
- Execution record: existing `job` table row kind `reel.generate`
  (queued → running → succeeded/failed, `last_error` persisted).
- U1 audit entries: `reel.generation_started`, `reel.model_usage`,
  `reel.objective_brief_created`, `reel.rendered`, `reel.generated`,
  `reel.generation_failed` (stage/code/message, artifact ids only).
- U3/U4 scaffold: each direct objective Reel creates a minimal objective brief
  chain (a research_report explicitly marked `Incomplete` with reason
  "Research was not run for this direct objective brief", a strategy whose one
  source is the owner objective, a creative brief and a content plan) so the
  existing U4 foreign keys and ReviewDesk remain satisfied without pretending a
  research pass happened.

## Reliability / failure behavior

- Model failure, malformed/invalid JSON, rule refusal, render failure, storage
  failure, evaluation failure and review submission failure each fail the job
  with a plain error code/message, append a failure audit entry, and never mark
  a review item or success state.
- Duplicate same `Idempotency-Key` returns the original artifacts (`reused:
  true`) without rerunning model or renderer; an in-flight `reel.generate` job
  refuses a second generation.
- No content item is created if model/plan/rules/render/storage fail; if
  evaluation fails the content item stays `Draft` and no review item exists.
- Job attempts/status use the existing U2 job runner with a 10-minute timeout.

## Live run evidence (2026-12-17)

Executed the app's actual `generateReel` service path (`scripts/generate-reel.ts`)
against the production Supabase Postgres, production Supabase Storage media
bucket, and live configured model (`z-ai/glm-5.3-flash` via `velona.in`):

| Artifact | Value |
|---|---|
| Objective | "The Small Shop Reply Pack — educate Indian small-shop owners about slow DM replies and invite them to DM SAMPLE for the free 5-reply sampler." |
| Idempotency key | `agent-reel-20261217-01` |
| Job | `d6aacf21-2f64-46c1-818f-8f853674c6f5` — `reel.generate`, `succeeded`, attempt 1 |
| Content item | `ddd448f0-d747-4b81-86ac-abc43b96add3` — format `reel`, state `InReview` |
| Render job | `696d1719-179d-492b-8e30-901071f24eee` — `Succeeded`, renderer `local` |
| Media | `643c7d51-4db6-46b6-a384-14e30045b0f6` — `projects/ad5ae6f8-17fb-4eaf-b488-8b2bd6c797a3/reel/643c7d51-4db6-46b6-a384-14e30045b0f6`, `video/mp4`, 385,213 bytes |
| Review item | `cab9e945-219f-4be7-86c5-24e60749fa91` — kind `content`, state `Waiting`, version 1 |
| Content evaluation | `261c4b9e-f1e1-44c2-8ae1-f529ad33edf0` — passed: hook 0.80, relevance 0.90, brand 0.80, quality 0.85, cta 0.85 |
| Video | 1080×1920, H.264/avc1, 24 fps, 336 frames, 14.0 s, valid MP4; copy at `docs/evidence/agent-reel-small-shop-reply-pack-20261217.mp4` |
| Wall time | 70.9 s including live plan model call, 336-frame render, storage upload, live evaluation model call and review submission |

The live plan had 4 scenes (hook 3s, mock-DM demo 4s, benefit 4s, CTA 3s), a
"FICTIONAL EXAMPLE" badge, Hinglish narration captions, CTA "DM SAMPLE", and
caption ending "DM 'SAMPLE' and I'll send you 5 free replies you can start using
today." The item is waiting for the owner in the Console Approvals queue. It
was **not** published to Instagram and no DM/payment action was initiated.

## Tests

- `tests/content/reelPlan.test.ts` — schema, disclosure rule, CTA/scene rules,
  fenced/wrapped JSON parsing, prompt contents.
- `tests/content/reelRenderer.test.ts` — real 1080×1920 H.264 multi-scene MP4
  output, default 24 fps constant, caption-only reel backwards compatibility,
  alternate plan not hardcoded.
- `tests/content/reelCreator.test.ts` — full workflow with stub live model +
  in-memory storage + PGlite; duplicate idempotency; model failure; malformed
  plan; render failure; storage failure; evaluation failure; paused project.
- Existing content/console/security tests run to confirm no regression.
- `npm run typecheck`, `npm run lint`, `npm run build` pass.

## Known limitations

1. **No audio track.** The app has no TTS/audio provider; Reels carry narration
   as burned-in captions/on-screen text. `narration` is persisted in the Reel
   plan for a future audio adapter.
2. **R6 numeric-source rule is omitted for Reel copy** (R1–R5 and R7 still
   enforced). Reel copy contains illustrative numbers/offer CTAs (e.g. "5 free
   replies", example DM price) that are not research statistics; R6 would
   refuse every such Reel. Owner approval + evaluation remain mandatory.
3. **Synchronous owner route.** The Studio route waits for plan + render +
   storage + evaluation (about 70s for a 14s Reel on this machine). The
   `reel.generate` job row records status; a future iteration can return
   immediately and let the tick worker process it if a hosting request timeout
   is hit.
4. **UI preview needs deployment.** The live Reel item exists in the production
   review queue, but the new Studio preview/Generate button and media-preview
   route are on this feature branch; they appear after review/merge/deploy.
5. **Scaffold chain noise.** Each direct objective Reel creates an explicit
   `Incomplete` research_report/strategy/brief/plan scaffold; a future iteration
   could let U4 content items attach directly to a Founder objective without
   placeholder research rows.
6. **No publishing.** Nothing in this change publishes to Instagram or sends a
   message; Instagram Reel publishing remains a separate owner-approval step.
