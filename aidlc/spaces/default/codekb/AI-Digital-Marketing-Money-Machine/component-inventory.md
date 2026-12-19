# Component Inventory — AI Founder

Each `##` heading is a component name used verbatim in
`reverse-engineering-timestamp.md` (`analyzed.components`). "Depends on" lists
internal modules and external services actually imported or called. Two
generations coexist: the retired/legacy single-owner five-unit foundation and
the newer project-scoped units u1–u9.

---

## shared

- **Path**: `src/shared/` — `result.ts`, `errors.ts`, `logger.ts`, `schemas.ts`, `env.ts`, `contracts/v1.ts`
- **Responsibility**: vocabulary shared by both generations. `Result<T, Failure>`; closed error code catalog with plain owner sentences; the single redacting structured logger; zod boundary schemas; required/optional env readers (`REQUIRED_ENV`, model/payment config or null, live flags, plain not-configured sentences); canonical C9/C10 hashing (`publish:v1`, `dm:v1`, `refund:`, review-kind hashes) used unchanged by U4/U5/U6.
- **Depends on**: `zod`, `node:crypto` (`contracts/v1.ts`), `process`/`console` (logger only).

## db

- **Path**: `src/db/` — `schema.ts`, `client.ts`, `indexes.ts`, `seed.ts`, `seed-u1.ts`, `seed-console.ts`
- **Responsibility**: the one process database handle (production `pg` pool `max:4`, `statement_timeout:5s`; or PGlite in-process for tests/e2e with concatenated `drizzle/*.sql` migration and optional seed on boot); `setDb` testing seam, `openDb`, `withTransaction`; the legacy/retired 34-table + 27-enum schema with checks, indexes, relations and inferred types; legacy index register; deterministic fixtures/reset (refuses `NODE_ENV=production`; also seeds new console fixtures under test flags).
- **Depends on**: `drizzle-orm` (`pg-core`, `node-postgres`, `pglite`), `pg`, `@electric-sql/pglite`, `node:fs`, `node:path`, `shared/env`, legacy `foundation/auth/password`, legacy `foundation/shop/pdf`.

## auth

- **Path**: `src/foundation/auth/` — `guard.ts`, `session.ts`, `password.ts`, `rate-limit.ts`, `request.ts`, plus `owner-session.ts`, `owner-profile.ts`
- **Responsibility**: legacy AccessGate owner boundary: branded legacy `OwnerSession` minted only by `requireOwner`; HMAC-signed cookie `ai_founder_session` over a server-side session row (30 days, slide at most once/min, WebCrypto for edge+node); argon2id hashing/verification (m=65536,t=3,p=1, PHC string); Postgres-backed rate limiting (5/min default); shared request helpers (JSON read, same-origin, session read, constant-time compare, response helpers, client address). Also u1's sibling `owner-session.ts` (branded u1 `OwnerSession`, `ownerFromRequest`, `issueOwnerSession` mirroring into `owner_session`, `readOwnerSession` row check) and `owner-profile.ts` (read-only owner id/email from `account`).
- **Depends on**: `@node-rs/argon2`, WebCrypto/`node:crypto`, `src/db/client` + `src/db/schema`, `foundation/session/store`, `shared/{errors,result}`.

## workspace

- **Path**: `src/foundation/workspace/settings.ts` (legacy u1)
- **Responsibility**: the single legacy workspace row: niche, model block (display-only), daily token cap (minimum 1000), pause/resume. `pause` accepts `by: 'ai' | 'owner'`; `resume` requires legacy `OwnerSession`; `pauseState` is session-free read used by tick/banner.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `foundation/auth/guard`.

## queue

- **Path**: `src/foundation/queue/` — `states.ts`, `transitions.ts`, `decide.ts`, `take.ts`, `sweep.ts`, `readiness.ts`, `suggestion.ts` (legacy u1)
- **Responsibility**: legacy queue state machine (11 states, 11 decisions, 16 events) as pure data table; AI `enqueue` (ceiling 10 under advisory lock, duplicate refusal, guardrail refusal shape); owner `approve`, `edit`, `reject`, `reapprove`, `resolveUnknown`; atomic consume `takeApproved` (`UPDATE ... RETURNING`), attempts, C2 result recording, approval standing rule; maintenance sweeps (48 h expiry, 1 h missed, 15 min stranded, plan-change apply), `hold`; per-kind readiness through ports; suggested posting time.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `foundation/auth/guard`, `foundation/rules/check`, `foundation/chronicle/append`.

## rules

- **Path**: `src/foundation/rules/` — `rules.ts`, `check.ts` (legacy)
- **Responsibility**: R1–R7 guardrails as data (politics/religion; guaranteed income; financial advice; private life of real person; unlawful; every factual claim needs covering source; source must be publisher+link or document id) with plain sentences; one `check` for three moments (`draft`, `product`, `publish`) that writes a `finding` + activity line and fails closed on engine error.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `foundation/chronicle/append`.

## facts

- **Path**: `src/foundation/facts/` — `write.ts`, `read.ts`, `fold.ts` (legacy)
- **Responsibility**: idempotent fact writers (comments, reach snapshots, sale/delivery/refund/click_out, visit, usage) with `ON CONFLICT DO NOTHING` on event id; `factsSince` across five tables on each table's timestamp; money folding M1–M5, `moneySummary`, `foldReach`, `reachSummary`, `usageSummary`, token/cost helpers, IST day key, `LIFETIME_CAP_PAISE = 50_000`.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `zod`.

## clock

- **Path**: `src/foundation/clock/` — `registry.ts`, `tick.ts`, `pending.ts` (legacy)
- **Responsibility**: legacy Conductor registry (`run`, `publish`, `manufacture`, `read`, `missed_run` handlers + ports), ordered tick (heartbeat → maintenance → missed-run → 04:00 run → drain pending triggers → consume/publish → read), IST helpers, fail-closed pause reads, `triggerManufacture`/`startRun`/`maintenancePass`, pending manufacture trigger storage/drain.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `foundation/chronicle/append`, `foundation/rules/check`, `foundation/queue/*`, `foundation/workspace/settings`.

## chronicle

- **Path**: `src/foundation/chronicle/append.ts` (legacy)
- **Responsibility**: append-only activity log (no update/delete; corrections supersede), heartbeat write and 30-minute health read, activity reads with cursor windows, `hasActionSince`.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/result`.

## voice

- **Path**: `src/foundation/voice/` — `connection.ts`, `publish.ts`, `read.ts`, `store.ts`, `registration.ts`, `platform/{client,credentials,shapes}.ts` (legacy u2)
- **Responsibility**: legacy Instagram connection with exactly three words (`not connected`, `connected`, `needs re-authorisation`) and token lifecycle; publish handler (idempotence, connection check, exact approved text, hashtags, buy link, image reachability, one platform call, C2 result, activity line); read handler (reconcile pending publications, owner "did it post?", comments on cursor, reach snapshots at most 20 posts, in-process single-flight); Graph client with live-call refusal (`INSTAGRAM_LIVE=1`), header-only token, no redirects; AES-256-GCM credential sealing.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `chronicle/append`, `facts/write`, `queue/{take,sweep}`, `clock/registry`, `platform/client` (Instagram Graph).

## mind

- **Path**: `src/foundation/mind/` — `run.ts`, `drafts.ts`, `angle.ts`, `playbook.ts`, `weekly.ts`, `stopLoss.ts`, `store.ts`, `image.ts`, `registration.ts`, `model/{client,prompt,shapes}.ts` (legacy u3)
- **Responsibility**: daily run inside DB lease (pause → budget → facts → one angle → one model call → parse → per-draft checks → queue → record); draft rules (completeness, source fetch with DNS/redirect refusal, limits 3/5/1, code-owned price ladder, source allowlist); code-drawn 1080×1350 JPEG image store; model client (45 s, JSON, live-host refusal); playbook arithmetic; Monday weekly read (funnel, exactly one weakest gate, at most one proposal, revert on loss, measure prior change); four-week stop-loss that may pause but never resume; registers `run` and `missed_run`.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `chronicle/append`, `facts/{read,fold}`, `queue/decide`, `rules/check`, `workspace/settings`, `clock/registry`, `node:dns`, R2/local image store, model provider.

## shop

- **Path**: `src/foundation/shop/` — `manufacture.ts`, `pdf.ts`, `storage.ts`, `delivery.ts`, `checkout.ts`, `links.ts`, `webhooks.ts`, `store.ts`, `registration.ts`, `provider/{razorpay,signature}.ts` (legacy u4)
- **Responsibility**: one approved listing → code-built PDF (deterministic, no model) → guardrail on product text → private store + verify readable → shop_product/product rows/buy link; delivery checks, streaming file and delivery fact; checkout creating provider payment link (never marks paid); signed raw-body payment/refund webhooks with confirmed-payment rule, orphans and reconciliation; `/go` click-outs to stored targets; registers `manufacture`.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `chronicle/append`, `facts/write`, `rules/check`, `queue/{sweep,take}`, `clock/registry`, `node:crypto`, `node:fs`, `node:stream`, `zod`, Razorpay API, R2/local product store.

## face

- **Path**: `src/foundation/face/` — `dashboard.ts`, `format.ts`, `export.ts` (legacy u5)
- **Responsibility**: dashboard's parallel reads + pause/freshness into one view model that computes no number; single ₹/IST/plural formatter (Indian grouping, no `Intl`); export per-table field allowlists, batched streaming generator, filename, exclusion note.
- **Depends on**: `src/db/client`, `src/db/schema`, `shared/*`, `chronicle/append`, `facts/fold`, `workspace/settings`.

## u1-foundation

- **Path**: `src/foundation/{db,audit,session,secret,project,connection,recovery}/` plus `src/foundation/auth/{owner-session,owner-profile}.ts`
- **Responsibility**: new project-scoped foundation: one tenancy root (`project`, `project_setting`, `lifecycle_state`), 7 owner-session table, encrypted `secret` store + AES-256-GCM key-versioned envelope, Instagram connection binding (unique provider account id), append-only `audit_entry` with `appendAudit`/`withAudit` exactly-one-audit transaction wrapper and keyset audit page, closed lifecycle transition table, owner-bound project repo, snapshot export/import (SHA-256 verified before transaction), `transaction()` helper and `STATEMENT_TIMEOUT_MS`, `scope()`/`ProjectId` tenancy guard, schema files for u1 plus `u2–u7` tables, `openDb`/`setDb` re-exports, env checks.
- **Depends on**: `src/db/client` (shared handle), `drizzle-orm` (`pg-core`), `shared/*`, `node:crypto`.

## u2-runtime

- **Path**: `src/foundation/{ledger,jobs,provider,media,reconcile}/` (+ `src/foundation/recovery` shares u1 area)
- **Responsibility**: the machine that spends money and stores files: Ledger money gate (reserve against ₹500 lifetime / ₹10-day caps atomically, settle/release with proof, overage hold/ack, money exceptions, caps view), ProviderHub (quality-first selection, capability timeouts/reservation window, reserve → operation row → dispatch → settle/release; key only in Authorization header; no silent fallback), provider HTTP clients (OpenAI/OpenRouter/generic with host allowlist/no redirect/raw body discard), console operation-confirmation/over-cap/provider-switch ports, durable job store + runner (`FOR UPDATE SKIP LOCKED`, lease expiry, 3 attempts, jittered retry, timeout), MediaStore + storage port (memory + Supabase REST adapter; project-keyed objects; HMAC delivery grants 7 days/5 downloads), reconciliation sweep batches, recovery snapshot helper.
- **Depends on**: `src/db/client`, `src/foundation/db/u2-schema`, `shared/*`, `foundation/audit/writer`, `foundation/secret/store`, `foundation/project/repo`, `node:crypto`, `zod`, model provider APIs, Supabase Storage.

## u3-brain

- **Path**: `src/foundation/brain/` — `researchDesk.ts`, `strategyMaker.ts`, `brainAsk.ts`, `grounding.ts`, `sourceGuard.ts`, `searchPlan.ts`, `brainRepo.ts`, `decisionStore.ts`, `metricsPort.ts`, `runtime.ts`
- **Responsibility**: sourced research (5 sections, at most 8 search calls via `ProviderHub.complete` search; claims without allowed URL/title/accessedAt dropped and audited; provenance/contributors immutable), strategy + C8 creative brief (at least two alternatives, sources only from fetched rows), grounded ask (newest 3 reports/latest strategy/C7 metrics rolling 7 days; deterministic grounding rewrite/refuse; `measured=false` says not measured yet), decision records (immutable expected; at most one shaped `proposedChange`; niche change stored only as proposal), untrusted-source guards, default unmeasured `MetricsPort`, route runtime seam.
- **Depends on**: `src/foundation/provider/hub`, `u3-schema`, `shared/*`, `foundation/audit/writer`, `foundation/db/tenancy`, `foundation/project/repo`, `node:crypto`.

## u4-content

- **Path**: `src/foundation/content/` — `contentRepo.ts`, `renderer.ts`, `renderService.ts`, `evaluator.ts`, `reviewDesk.ts`, `approvalGate.ts`, `runtime.ts`
- **Responsibility**: project-scoped content plans/items (format `single_image|carousel|reel`, caption/media/version, affiliate disclosure), canonical contentHash binding; deterministic local renderer (1080×1080 PNG via zlib; 1080×1920 H.264 MP4 via `h264-mp4-encoder`) with Canva/Gemini seams gated/fallback and U2 `content_render` jobs/MediaStore; evaluation gate via ProviderHub reasoning (five 0..1 scores, threshold 0.6, failure reasons, Draft stays); ReviewDesk cross-project keyset approval queue and decisions (global lock order, version/hash binding, edit invalidates approvals, pause/resume hooks, retries); ApprovalGate single-use 15-minute tuple-bound Authorization (authorize/consume with revalidation); route runtime seam; every mutation audited in same transaction.
- **Depends on**: `u4-schema`, `src/db/client`, `shared/contracts/v1`, `shared/*`, `foundation/provider/hub`, `foundation/jobs`, `foundation/media`, `foundation/audit/writer`, `foundation/db/tenancy`, `foundation/ledger` (via hub), `h264-mp4-encoder`, `node:zlib`, `node:crypto`.

## u5-instagram

- **Path**: `src/foundation/instagram/` — `publication.ts`, `dm.ts`, `comments.ts`, `insights.ts`, `webhook.ts`, `connection.ts`, `client.ts`, `repo.ts`, `runtime.ts`, `tick.ts`, `errors.ts`, `platform/`-equivalent shapes in client
- **Responsibility**: only Instagram caller and `InsightSnapshot` owner: publish after U4 approved version/hash + C10 hash recompute + single-use authorization consumed on call edge + `instagram_publish` job; bind Publication to reviewItem/version/contentHash; partial unique `(project_id, platform_post_id)`; reconciliation via explicit recent-media/messages reads, `ManualReview` for ambiguous/unknown with owner confirm/new-attempt atomic claim, never blind resend; DM replies require approved `dm_reply` item, full DM hash, open 24-hour window rechecked at send; comments/mentions stored project-scoped, never auto-replied; raw-body HMAC webhook with deterministic event keys and duplicate handling; native insights with separate source/level, deterministic dedupeKey, ≤500-row chunks, C7 facts; connection guard using U1 connection/secret; bounded job drain; runtime seam with stub client.
- **Depends on**: `u5-schema`, `src/db/client`, `foundation/db/tenancy`, `foundation/content/{approvalGate,reviewDesk}`, `shared/contracts/v1`, `foundation/jobs`, `foundation/media`, `foundation/audit/writer`, `foundation/project/repo`, `foundation/connection/store`, `foundation/secret/store`, `foundation/brain/metricsPort`, `node:crypto`, Instagram/Meta Graph API.

## u6-commerce

- **Path**: `src/foundation/commerce/` — `listing.ts`, `checkout.ts`, `webhook.ts`, `delivery.ts`, `refund.ts`, `affiliate.ts`, `commissionImport.ts`, `contentDeal.ts`, `privacy.ts`, `retention.ts`, `outbox.ts`, `readModels.ts`, `repo.ts`, `paymentClient.ts`, `runtime.ts`, `tick.ts`, `config.ts`, `errors.ts`, `refundKey.ts`
- **Responsibility**: commerce and customer-data unit: offers, listings (create/edit submit to U4 ReviewDesk; public preview/checkout re-read U4 ReviewItem/Approval; never approves), public checkout (U4 sell authorization consumed, Razorpay payment link, Pending checkout only, 30-min expiry), signed payment webhook (raw-body HMAC before parse, `pay:<event.id>` dedupe, Sale + fact outbox + audit in one tx, refusal audits), private delivery via U2 MediaStore with 60 s timeout/503 and atomic counts, durable idempotent refund state machine consuming U4 console authorizations with Razorpay reconcile and explicit owner resolution, affiliate links + tracked `/go` redirect (ClickOut + outbox click in one tx), commission CSV/report import (≤500-row chunks, dedupe, confirmed facts only), content deals (deliverables approval + owner payment confirm), retention policies/data requests/exports/deletions with anonymization and financial rows retained, transactional C7 fact outbox with deterministic facts and backoff drain, project-scoped repository/read models (keyset ≤50), bounded tick jobs (checkout expiry, refund reconcile, fact drain, retention), closed 19-code error set, stub-safe runtime seam and no live payment calls in tests.
- **Depends on**: `u6-schema`, `src/db/client`, `foundation/db/tenancy`, `foundation/content/{approvalGate,reviewDesk}`, `foundation/media/store`, `foundation/jobs`, `foundation/brain/metricsPort`, `foundation/audit/writer`, `foundation/project/repo`, `shared/*`, `node:crypto`, Razorpay API.

## u7-learning

- **Path**: `src/foundation/learning/` — `metricsVault.ts`, `playbook.ts`, `weeklyAnalysis.ts`, `experiment.ts`, `planChange.ts`, `domain.ts`, `repo.ts`, `readModels.ts`, `runtime.ts`, `tick.ts`, `validation.ts`, `errors.ts`
- **Responsibility**: deterministic learning loop: C7 MetricsPort implementation over `learning_*` projection tables (idempotent facts + daily rollups, `measured:false` never zero, no PII/payload logs), append-only playbook entries/evidence with S/N/net confidence (retire keeps history), weekly analysis (one per ISO week/rolling IST window; `NotEnoughData` honest; `Ready` weakest gate, pattern evidence, due experiment evaluation, failure pivot/owner question, at most one plan-change proposal from newest unused DecisionRecord), experiments (one per PlanChange, planned→running→evaluated with same gate type), PlanChange proposal/approval binding/niche application via U1 `applyApprovedNicheChange`, owner answers, bounded dedicated tick (≤20 eligible projects, 45 s budget, 10 s per project, idempotent), bounded payload validation, closed 9-code error set, read models for console; no external calls or provider spend.
- **Depends on**: `u7-schema`, `src/db/client`, `foundation/db/tenancy`, `foundation/audit/writer`, `foundation/brain/decisionStore`, `foundation/content/reviewDesk` (via planChange), `foundation/project/repo`, `shared/*`.

## u8-console

- **Path**: `src/foundation/console/` (`portfolioView.ts`, `approvalsView.ts`, `projectView.ts`, `studioView.ts`, `brainView.ts`, `settingsView.ts`, `types.ts`, `session.ts`, `validation.ts`, `errors.ts`, `format.ts`, `safe-link.ts`, `sections.ts`, `ui-state.ts`), `src/components/console/{shell,primitives,screens,islands}.tsx`, `src/app/console/**` (6 pages/layout + `console.css`), `src/app/api/console/**` (22 POST routes)
- **Responsibility**: the owner's project-scoped console. Server pages gate via `requireConsoleOwner` (owner cookie + row), call view builders that fan out to unit read models with `safeSection`/`dataOr` and return safe DTOs (no raw rows/secrets/tokens/customer PII; links checked by `safeLink`); screens and 24 client islands cover portfolio, approvals, project lifecycle/settings/run/operations/caps/providers/Instagram/data controls/refunds, studio (content review/render retry), brain (research/ask/plan-change), settings; BFF routes enforce `consoleGuard` (DB + owner session 401 + same-origin 403 + strict zod 400 + owned project 404) and closed refusal mapping; format helpers do formatting only; validation schemas shared by client and server.
- **Depends on**: `u1-foundation` (auth/project/session), `u2-runtime` (ledger caps view, provider operations, jobs), `u3-brain`, `u4-content`, `u5-instagram`, `u6-commerce`, `u7-learning`, `shared/*`, `next/*`, `react`.

## u9-operations

- **Path**: `src/foundation/operations/` (`crypto.ts`, `exporter.ts`, `storage.ts`, `service.ts`, `checks.ts`, `alerts.ts`, `audit.ts`, `readiness.ts`, `log.ts`, `time.ts`, `types.ts`, `health-config.ts`, `errors.ts`) + `scripts/ops*.mjs`, `docs/ops-runbook.md`, `.github/workflows/ops-backup.yml`, `.github/workflows/ops-drill.yml`
- **Responsibility**: free-tier operations: generic logical table export/import with canonical SHA-256 row checksums and metadata; AES-256-GCM snapshot encryption (gzip plaintext, fresh nonce, key-version ring, envelope `{keyVersion,nonce,authTag,ciphertext}`), manifest schema/checksum; artifact storage adapters (memory/directory/GitHub Actions) with put-if-absent by snapshot id and bounded retention math; daily IST backup + weekly Sunday upload + missed-backup watch; weekly/monthly isolated restore drill (refuses production; verifies manifest/checksum/key/schema/row counts/checksums/readiness); owner-only local restore CLI (token hash constant-time, target guard, rollback, clears `owner_session`); `/api/ready` checks (database, storage, queue) with timeouts and closed logs; closed error/log vocabularies; deduped GitHub issue alerts and C2 ops audit; health/readiness monitor logic; IST calendar helpers.
- **Depends on**: `node:crypto`, `node:zlib`, `node:fs`, `pg`/PGlite via shared client, `foundation/audit/writer`, `foundation/media/storage`, `foundation/chronicle/append` (heartbeat), `shared/*`, GitHub Actions artifacts/API.

## app

- **Path**: `src/app/` — pages/layouts, legacy API routes, client components, shared route helpers under `src/app/api/{projects,commerce,learning}/shared.ts`
- **Responsibility**: legacy server-rendered screens (`/`, `/signin`, `/setup`, `/queue`, `/activity`, `/weekly`, `/sales`, `/settings`, `/connection`, `/buy/[token]`, `/download/[token]`) and their client components (`blocks.tsx`, `nav.tsx`, `queue-board.tsx`, `settings-form.tsx`, `run-now-button.tsx`, `connection-panel.tsx`, `setup-steps.tsx`, `signin-form.tsx`, `pay-button.tsx`/`commerce-pay-button.tsx`, `needs-attention.tsx`, `resend-link.tsx`, `weekly/*`); HTTP surface for legacy routes and new unit routes (`/api/projects*`, `/api/jobs`, `/api/brain`, `/api/content`, `/api/review`, `/api/instagram*`, `/api/webhooks/*`, `/api/commerce/*`, `/api/learning/*`, `/go/[token]`); `middleware.ts` sibling. (Console pages/BFF are counted under `u8-console`.)
- **Depends on**: all legacy units (`voice`, `mind`, `shop`, `face`, `queue`, `rules`, `facts`, `clock`, `chronicle`, `auth`), `u1-foundation`…`u7-learning` services for new routes, `src/db/client`, `shared`, `ui`, `next/*`, `react`.

## ui

- **Path**: `src/ui/` — `banner.tsx`, `button.tsx`, `empty.tsx`, `field.tsx`, `tokens.css`; plus `src/app/console/console.css`
- **Responsibility**: presentational primitives and design tokens for the legacy screens (Banner text+action never colour alone, Button variants with 44 px tap target, Empty, Field; CSS custom properties); console uses its own `components/console/primitives.tsx` and `console.css`.
- **Depends on**: `react` only.

## middleware

- **Path**: `src/middleware.ts`
- **Responsibility**: edge front door — same-origin check for POST/PUT/PATCH/DELETE except `PUBLIC_API` (`/api/health`, `/api/ready`, `/api/tick`, `/api/auth`, `/api/webhook`, `/api/checkout`) and `/api/console/*`; cookie signature verification (`SESSION_COOKIE`, `verifyCookieValue` WebCrypto) for `/api/projects*` (401 JSON refusal) and protected page prefixes (`/queue`, `/activity`, `/settings`, `/setup`, `/weekly`, `/sales`, `/console` → redirect `/signin`, `/console` target passed as `next`); matcher covers those pages plus `/api/:path*`; performs no DB work.
- **Depends on**: `next/server`, `foundation/auth/session` (WebCrypto + cookie constants only).

## scripts

- **Path**: `scripts/` — `ops.mjs`, `ops-runtime.mjs`, `ops-backup.mjs`, `ops-backup-watch.mjs`, `ops-drill.mjs`, `ops-restore.mjs`, `ops-monitor.mjs`, `console-budget.mjs`, `console-timing.mjs`, `quality-probe.mjs`, plus `.d.mts` declarations
- **Responsibility**: standalone Node 22 ESM tooling: read-only `npm run ops -- status` store/ledger read-out; U9 backup/watch/drill/restore/monitor wrappers and runtime context mirroring typed operations modules (encrypted backup envelopes, manifests, checksums, retention/quota); U8 console JS budget gate (gzipped First Load JS ≤180 KB) and production timing gate (p95 navigation; 20 samples after warm-ups; spawns production build + seeded PGlite); one-off `quality-probe.mjs` reads `.env` and calls the configured model (not wired to scripts; safe to delete); declaration files for TS consumers/tests.
- **Depends on**: Node built-ins (`node:crypto`, `zlib`, `fs`, `path`, `url`), `tests/ops/*` import them; `ops.mjs` optionally uses `pg`/PGlite.

---

See `dependencies.md` for the external package map and `code-structure.md` for
file-level classification.
