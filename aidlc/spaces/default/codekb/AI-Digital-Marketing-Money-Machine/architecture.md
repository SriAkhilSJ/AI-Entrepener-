# Architecture — AI Founder

## Architecture Analysis

### System Overview

One Next.js 15 (App Router) deployable, TypeScript throughout, server-rendered
pages plus route handlers, with relational Postgres behind Drizzle ORM. There is
no separate worker, queue service, cache or message broker. "Async" work is an
external scheduler hitting tick-token routes (`POST /api/tick` and dedicated
`/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`), plus
in-process bounded job drains and the U2 job table (`FOR UPDATE SKIP LOCKED`).

Two generations share the deployable and the database:

| Generation | Folders | What it owns |
|---|---|---|
| Legacy / retired five-unit single-owner app | `src/db/*` (34 tables), `src/foundation/{auth(guard,session,password,rate-limit,request),workspace,queue,rules,facts,clock,chronicle,voice,mind,shop,face}`, legacy `src/app/**` pages and APIs | Legacy screens `/`, `/queue`, `/weekly`, `/sales`, `/activity`, `/settings`, `/connection`, `/setup`, `/signin`, `/buy`, `/download`; queue state machine, R1–R7, fact store/fold, clock/registry, Legacy Instagram publisher/read, mind run/weekly/stop-loss, shop manufacture/PDF/Razorpay links, face dashboard/export |
| Newer project-scoped units u1–u9 | `src/foundation/{db,audit,session,secret,project,connection,recovery}` (u1), `{ledger,jobs,provider,media,reconcile}` (u2), `brain` (u3), `content` (u4), `instagram` (u5), `commerce` (u6), `learning` (u7), `console` + `components/console` + `/console` + `/api/console` (u8), `operations` + `scripts/ops*.mjs` (u9) | `project` tenancy root + `audit_entry` (C2), `owner_session`, encrypted `secret`, `instagram_connection`; money gate Ledger + ProviderHub + Job runner + MediaStore; sourced Brain research/strategy/grounded ask/decision records; Content plan/render/evaluate/ReviewDesk/ApprovalGate; Instagram publish/DM/insights/webhooks; Commerce offers/listings/checkout/webhooks/delivery/refunds/affiliate/commissions/privacy/outbox; Learning metrics vault/playbook/weekly/experiments/plan changes; Console portfolio/approvals/project/brain/studio/settings; U9 encrypted backup/restore/monitoring |

Shared: `src/shared` (Result/Failure, plain messages, redacting logger, zod
schemas, env helpers, canonical v1 contract hashes), `src/ui` + `src/components/console`
presentational components, `src/middleware.ts` edge origin/cookie check.

### Architectural Style

**Modular monolith, server-rendered, database-as-coordination.** Evidence:

- One `package.json`, one Next.js app, one `src/`, no workspaces.
- One process-wide database handle in `globalThis` (`src/db/client.ts`);
  production `pg` pool vs PGlite chosen by `DATABASE_DRIVER`, `setDb` testing
  seam, `withTransaction` helper.
- Coordination through rows/constraints: unique keys, partial unique indexes,
  check constraints, `FOR UPDATE SKIP LOCKED` job claims, `run_lease` (legacy),
  transactional fact outbox (`commerce_fact_outbox`), append-only audit/evidence
  triggers.
- Server components read; client components post to route handlers; APIs are
  HTTP JSON with one success/failure shape.
- Units communicate through typed modules/ports and registered handlers rather
  than network calls: legacy Conductor `registry()` holds `run`, `missed_run`,
  `publish`, `read`, `manufacture`; newer units import each other's public
  service functions (e.g. U4 `approvalGate` used by U5/U6/U7, U2 `ProviderHub`
  used by U3/U4/U6, U7 `MetricsPort` over learning projection).
- Security boundary is structural: branded `OwnerSession` types in both
  generations; `scope(projectId)` branded `ProjectId` for newer tenancy;
  provider keys and tokens sealed with AES-256-GCM (`secret/crypto-box.ts`,
  legacy `voice/platform/credentials.ts`).

### Component Relationships

```mermaid
flowchart TD
    subgraph Edge["Edge"]
        MW["src/middleware.ts<br/>origin check + cookie signature"]
    end

    subgraph App["Next.js app src/app"]
        LegacyPages["Legacy pages<br/>/ /queue /weekly /sales /settings /connection /setup /signin /buy /download /activity"]
        ConsolePages["Console pages<br/>/console /approvals /projects/[id] /brain /studio /settings"]
        Client["Client components<br/>legacy boards/forms + components/console"]
        LegacyAPI["Legacy route handlers<br/>auth queue settings run connection plan-change checkout deliver download export webhook tick"]
        NewAPI["New route handlers<br/>projects jobs brain content review instagram commerce learning console webhooks"]
    end

    subgraph Legacy["Legacy five-unit foundation"]
        LAuth["auth: guard, session, password, rate limit, request"]
        LWS["workspace settings"]
        LQ["queue + rules + clock + chronicle"]
        LFact["facts fold + write/read"]
        LVoice["voice: connection, publish, read, platform client"]
        LMind["mind: run, drafts, weekly, playbook, stop-loss, model/image"]
        LShop["shop: manufacture, pdf, storage, checkout, delivery, links, webhooks, razorpay"]
        LFace["face: dashboard, format, export"]
    end

    subgraph U1["u1-foundation"]
        DB1["db: client, tenancy scope(), schema"]
        AUD["audit: writer, withAudit, page"]
        OS["auth/owner-session + session + secret + project + connection"]
        REC["recovery snapshot"]
    end
    subgraph U2["u2-runtime"]
        LED["ledger + caps-view"]
        HUB["provider hub, selection, clients, operations"]
        JOB["jobs store + runner"]
        MED["media storage + store/delivery grants"]
        RC["reconcile + recovery"]
    end
    subgraph U3["u3-brain"]
        BRAIN["researchDesk, strategyMaker, brainAsk, decisionStore, grounding, sourceGuard"]
    end
    subgraph U4["u4-content"]
        CONTENT["contentRepo, renderer/renderService, evaluator, reviewDesk, approvalGate, runtime"]
    end
    subgraph U5["u5-instagram"]
        IG5["publication, dm, comments, insights, webhook, connection, client, tick"]
    end
    subgraph U6["u6-commerce"]
        COM["offers, listings, checkout, webhook, delivery, refund, affiliate, commissions, deals, privacy, retention, outbox, tick"]
    end
    subgraph U7["u7-learning"]
        LRN["metricsVault, playbook, weeklyAnalysis, experiment, planChange, tick"]
    end
    subgraph U8["u8-console"]
        CON["console views, views builders, session, validation, errors"]
    end
    subgraph U9["u9-operations"]
        OPS["ops crypto, exporter, storage, alerts, readiness, log, service + ops scripts"]
    end
    subgraph Shared["Shared"]
        SH["shared: result, errors, logger, schemas, env, contracts/v1"]
        UI["ui + components/console"]
    end

    PG[("Postgres / PGlite<br/>one database, two schema families")]
    IG["Instagram / Meta Graph API"]
    RZ["Razorpay API"]
    MP["Model providers<br/>OpenAI/OpenRouter/generic via ProviderHub"]
    OBJ["R2 / local stores / Supabase Storage"]
    GH["GitHub Actions artifacts + external monitor"]

    MW --> LegacyPages
    MW --> ConsolePages
    ConsolePages --> CON
    ConsolePages --> UI
    LegacyPages --> LFace
    LegacyPages --> LMind
    LegacyPages --> LShop
    Client --> LegacyAPI
    Client --> NewAPI
    LegacyAPI --> LAuth
    LegacyAPI --> LQ
    LegacyAPI --> LMind
    LegacyAPI --> LShop
    LegacyAPI --> LVoice
    LegacyAPI --> LFace
    NewAPI --> OS
    NewAPI --> DB1
    NewAPI --> BRAIN
    NewAPI --> CONTENT
    NewAPI --> IG5
    NewAPI --> COM
    NewAPI --> LRN
    NewAPI --> CON
    NewAPI --> JOB
    NewAPI --> HUB
    CON --> BRAIN
    CON --> CONTENT
    CON --> IG5
    CON --> COM
    CON --> LRN
    CON --> LED
    CON --> HUB
    CON --> OS
    LQ --> LMind
    LQ --> LVoice
    LQ --> LShop
    LQ --> LFact
    LVoice --> IG
    LMind --> MP
    LMind --> OBJ
    LShop --> RZ
    LShop --> OBJ
    BRAIN --> HUB
    BRAIN --> OS
    CONTENT --> HUB
    CONTENT --> JOB
    CONTENT --> MED
    CONTENT --> AUD
    CONTENT --> OS
    IG5 --> CONTENT
    IG5 --> JOB
    IG5 --> LED
    IG5 --> MED
    IG5 --> IG
    IG5 --> AUD
    COM --> CONTENT
    COM --> OS
    COM --> MED
    COM --> LED
    COM --> RZ
    COM --> JOB
    COM --> LRN
    LRN --> CONTENT
    LRN --> BRAIN
    LRN --> OS
    LRN --> AUD
    HUB --> LED
    HUB --> JOB
    HUB --> MP
    HUB --> OS
    JOB --> DB1
    MED --> OBJ
    LED --> DB1
    AUD --> DB1
    OS --> DB1
    REC --> DB1
    LAuth --> PG
    LWS --> PG
    LAuth --> PG
    LQ --> PG
    LFact --> PG
    LVoice --> PG
    LMind --> PG
    LShop --> PG
    LFace --> PG
    DB1 --> PG
    OPS --> GH
    OPS --> PG
    SH --> Legacy
    SH --> U1
    SH --> U2
    SH --> U3
    SH --> U4
    SH --> U5
    SH --> U6
    SH --> U7
    SH --> U8
    SH --> U9
```

**Text fallback:** the edge middleware guards pages and writes; legacy server
pages read through the legacy face/mind/shop modules and post to legacy route
handlers; console pages call U8 view builders which read U1–U7 repositories; new
route handlers authenticate with the U1 owner session or tick token and call the
owning unit's services; U2 ProviderHub is the only money/provider path and uses
the Ledger and Job runner; U4 ReviewDesk/ApprovalGate is the shared approval
core for U5/U6/U7; U5 talks to Instagram, U6 to Razorpay and MediaStore, U3/U4/U6
to ProviderHub; both generations share one database handle and Postgres database
while owning separate table-schema files.

### Data Flow

1. **Legacy drafting and approval**: scheduler → `/api/tick` → legacy
   `clock/tick.ts` → registered `run` (memory `mind/run.ts`) → pause/budget →
   one model call → draft checks + R1–R7 → `queue/decide.enqueue` →
   `queue_item` + `decision` + `activity_entry`; owner `POST /api/queue` →
   `OwnerSession` → transition row.
2. **Legacy publish and money**: tick → maintenance sweeps → readiness →
   publish rule check → `takeApproved` atomic consume → `voice/publish.ts` →
   Instagram Graph → `recordPublishResult`; buyer `/go/<token>` → click-out fact
   → `/api/checkout` → Razorpay link → signed `/api/webhook/payment` → sale row
   → delivery/token → delivery fact → fold counts revenue; `/api/webhook/refund`
   records refund.
3. **New console project flow**: `POST /api/console/projects` (owner session +
   same-origin + strict zod) → `projectRepo` creates project/settings/lifecycle
   state in a transaction with audit; every later console write uses
   `consoleGuard` + `ownedProject` (`requireOwnedProject`) and unit service.
4. **Brain**: `POST /api/console/brain/research` → U3 `runResearch` →
   `ProviderHub.complete` (`search` capability, operationRef) per search plan
   → sourced claims + `Source` rows + provenance → `strategyMaker` reasoning
   call → strategy/creative brief → `decisionStore` holds at most one
   `proposedChange`; `ask` runs grounding check; all mutations audited.
5. **Content → approval → publish**: U4 plans/items → local PNG/MP4 render via
   `h264-mp4-encoder` into U2 `MediaStore` (`content_render` job; Canva/Gemini
   seams gated/fallback) → evaluation via ProviderHub `reasoning`
   (`hook/relevance/brand/quality/cta` ≥ threshold) → `reviewDesk`
   submit/approve/reject/edit with tuple locks and audit → `approvalGate`
   authorizes a single-use 15-minute tuple-bound `Authorization` → U5
   `publication.ts` consumes authorization, enqueues `instagram_publish` job,
   reconciles via `listRecentMedia` on uncertainty, never auto-resends
   `ManualReview`; insights draw into `instagram_insight_snapshot` and C7 facts.
6. **Commerce**: offers → listings (submitted to U4 ReviewDesk; U6 never
   approves) → public `/buy/[token]` reads approved U4 preview → `POST
   /api/buy/[token]/checkout` public rate-limited consumes U4 sell
   authorization then `PaymentClient.createCheckout` (Razorpay payment link)
   writing only Pending Checkout → signed `POST /api/webhooks/payment` raw-body
   HMAC creates Sale + outbox + audit in one transaction → owner
   `POST /api/commerce/sales/[saleId]/delivery` issues MediaStore delivery grant
   (7 days / 5 downloads) → public `GET /api/commerce/delivery/[deliveryId]`
   streams file; refunds follow U4 console `authorizeRefund` → durable
   Requested/Dispatching/... state machine with Razorpay idempotency and manual
   resolution; commission imports/content deals/privacy/retention/outbox drain
   in bounded ticks.
7. **Learning**: C7 `MetricsPort` (`metricsVault`) records idempotent facts and
   daily rollups; `POST /api/learning/weekly/run` or U7 tick computes rolling
   IST week analysis (`NotEnoughData` or `Ready`), weakest gate, playbook
   evidence, evaluates Running experiments, asks owner questions or proposes a
   PlanChange through U4 ReviewDesk; U1 `applyApprovedNicheChange` applies an
   approved niche change; plan-change sync binds approval.
8. **Console reads**: `foundation/console/*View.ts` builders fan out to unit
   read models via `safeSection`/`dataOr`, returning safe DTOs (no raw rows,
   secrets, tokens or customer PII); console pages render shell + screens +
   client islands; `/api/console/*` BFF routes mirror writes.
9. **Operations**: U9 modules and `.mjs` scripts export logical tables, gzip,
   AES-256-GCM encrypt, store checksummed artifacts (GitHub Actions artifacts /
   memory / directory adapters), restore with checksum/decrypt verification,
   append C2 audit via U1, run readiness checks for `/api/ready`, and prune
   bounded retention.

### Key Design Decisions

| Decision | Where | Consequence |
|---|---|---|
| One schema family per generation, one database | `src/db/schema.ts`; `src/foundation/db/{schema,u*-schema}.ts`; `src/db/client.ts` | Legacy 34 tables and new 64 tables coexist; every query must respect the active schema's constraints; PGlite reproduces both via concatenated migrations |
| Project tenancy guard as branded type | `src/foundation/db/tenancy.ts` (`scope`) | Newer units cannot compile a project query without a validated `projectId` + predicate; missing scope is `MISSING_PROJECT_SCOPE` |
| Owner authority as branded type | `src/foundation/auth/guard.ts`, `owner-session.ts` | Bot/clock code has no owner session value; routes must go through guard |
| One mutation, one audit entry, one transaction | `src/foundation/audit/unit-of-work.ts` (`withAudit`), DB trigger | Audited mutations roll back if audit append fails; audit is insert-only |
| Queue state machine as data (legacy) | `src/foundation/queue/states.ts`, `transitions.ts` | Tests walk every row; code cannot drift silently |
| Clock calls registered handlers (legacy) | `src/foundation/clock/{registry,tick}.ts` | Missing handler is `NOT_READY`; legacy units can ship independently |
| Ledger as the single money gate | `src/foundation/ledger/ledger.ts`; `provider/hub.ts` | No provider call without reserve against ₹500 lifetime / ₹10-day caps; settle/release proof required; exceptions/overage hold |
| ProviderHub is the only provider caller | `src/foundation/provider/*`, used by Brain/Content/Commerce | Key only in Authorization header; selection by quality score; no silent provider fallback |
| Shared approval core | `src/foundation/content/reviewDesk.ts`, `approvalGate.ts` | U5/U6/U7 consume U4 approvals/authorizations; tuple-bound, version/hash-bound, single-use |
| Transactional outbox for C7 metrics | `src/foundation/commerce/outbox.ts`, `commerce_fact_outbox` | Domain write and fact enqueue commit together; async drain with backoff; never inline in webhook/redirect |
| Closed error codes + plain sentences | `shared/errors.ts`, per-unit `errors.ts`, `app/api/*/shared.ts` | Clients see plain code/message/retryable; logs carry closed fields only |
| Live-call refusal by construction | platform/model/payment clients require `*_LIVE=1` plus keys; tests inject stubs/runtime seams (`*/runtime.ts`) | Tests/CI never reach live providers; CI workflow also refuses live flags/secrets |
| Free-tier deployment posture | `next.config.mjs`, `docs/ops-runbook.md`, `README.md` | Node 22, Postgres connection string, GitHub Actions artifacts for backups, external free uptime monitor; no Docker/paid service required |
| Dual-generation coexistence, not migration | Legacy routes/pages remain live and tested alongside `/console` and new `/api/*` | Faster parallel feature delivery, but duplicated concepts/schema and documentation drift (see `code-quality-assessment.md`) |

### Improvement Opportunities

- **Middleware public-API gap**: `src/middleware.ts` `PUBLIC_API` covers
  `/api/webhook` and `/api/tick` prefixes, but not `/api/webhooks/*` or the new
  `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` paths;
  provider/scheduler POSTs without `Origin` would be refused at the edge.
- **Unify or clearly fence legacy and current stacks**: duplicate concepts
  (`queue_item`/`review_item`, `webhook`/`webhooks`, `/queue` vs
  `/console/approvals`, two middleware/session models sharing one cookie) raise
  onboarding and regression risk.
- **Schema/migration hygiene**: migration snapshots stop at 0006 while SQL goes
  to 0013; two `0001_*` files sort lexicographically; 98 tables across two
  schema families need an authoritative ownership map.
- **Module size**: several 1,000–2,100-line modules (`reviewDesk.ts`,
  `commerce/repo.ts`, `learning/repo.ts`, `ledger.ts`, `islands.tsx`) could be
  split along documented section boundaries without changing behavior.
- **Concurrency hardening**: legacy rate limiter read-then-write race; module
  globals (`__setReadyChecksForTest`, `setHealthTimeoutMsForTest`, legacy
  registry/`readInFlight`) are single-process assumptions.
- **Documentation drift**: README ends at U6; U7/U8/U9 rely on module headers
  and `docs/ops-runbook.md`; no generated API reference.
- **Dead code/config cleanup**: unused `@noble/hashes`, unused legacy env vars,
  stale TODO header in `media/storage.ts`, one-off `scripts/quality-probe.mjs`,
  static `demo/index.html`.

## Interaction Diagrams

### 1. Legacy draft → guardrail → queue → approve

```mermaid
sequenceDiagram
    autonumber
    participant Sched as Scheduler
    participant Tick as POST /api/tick
    participant Clock as clock/tick.ts
    participant Mind as mind/run.ts
    participant Model as Model provider
    participant Drafts as mind/drafts.ts
    participant Rules as rules/check.ts
    participant Queue as queue/decide.ts
    participant Owner as Owner browser
    participant Api as POST /api/queue

    Sched->>Tick: X-Tick-Token
    Tick->>Clock: tick now
    Clock->>Clock: heartbeat, sweeps, pause read
    Clock->>Mind: registered run handler
    Mind->>Mind: paused? budget? usage facts
    Mind->>Model: one call, 45s, JSON
    Model-->>Mind: drafts + usage
    Mind->>Drafts: completeness, source fetch, limits
    Drafts->>Rules: check at draft moment
    Rules-->>Drafts: allowed or plainReason
    Drafts->>Queue: enqueue accepted drafts
    Queue->>Queue: advisory lock, ceiling, duplicate check, insert + decision + activity
    Queue-->>Mind: queueItemId or refusal
    Mind-->>Clock: run state, counts
    Owner->>Api: approve + scheduledFor
    Api->>Api: read legacy session row, requireOwner
    Api->>Queue: approve with OwnerSession
    Queue->>Queue: transition, decision row, item approved
    Api-->>Owner: ok
```

**Text fallback:** the scheduler triggers the legacy tick with a shared secret;
the tick writes a heartbeat, sweeps, reads pause and calls the registered run
handler; the run checks pause and budget, makes one model call, then checks each
draft for completeness, sources and R1–R7 before enqueueing; the owner later
approves with a time through `/api/queue`, which mints a legacy `OwnerSession`
before touching the item.

### 2. New console: project → research → content → ReviewDesk approval

```mermaid
sequenceDiagram
    autonumber
    participant Owner as Owner browser
    participant MW as middleware.ts
    participant BFF as POST /api/console/*
    participant Guard as consoleGuard + ownedProject
    participant U1 as u1 project/audit
    participant U2 as u2 ProviderHub + Ledger + Jobs
    participant U3 as u3 brain
    participant U4 as u4 content ReviewDesk/ApprovalGate
    participant U8 as u8 console views

    Owner->>MW: request /console or /api/console/*
    MW->>MW: verify cookie signature (protected pages/owner api)
    MW->>BFF: continue
    BFF->>Guard: session + same-origin + strict zod body
    Guard->>U1: ownerFromRequest + requireOwnedProject
    BFF->>U3: runResearch / askBrain / propose latest decision
    U3->>U2: ProviderHub.complete(search|reasoning, operationRef)
    U2->>U2: choose provider, reserve against caps, dispatch, settle/release
    U3->>U1: appendAudit + sources/strategy/decision rows
    BFF->>U4: create plan/item, render job, evaluate, submit
    U4->>U2: content_render job + MediaStore put
    U4->>U2: evaluation reasoning call
    U4->>U1: audit + review_item (Waiting)
    Owner->>BFF: POST /api/console/decide approve
    BFF->>U4: approveItem (bound version + contentHash)
    U4->>U4: lock lifecycle_state -> content_item -> review_item -> approval; audit
    U4-->>Owner: ok (approval active)
    Owner->>BFF: open /console/approvals
    BFF->>U8: readApprovalsView
    U8->>U4: listApprovalQueue (keyset cursor)
    U8-->>Owner: safe ApprovalCardView list
```

**Text fallback:** the owner calls console BFF routes behind the edge cookie
check; each route re-checks the U1 owner session, same-origin on writes, strict
zod body and project ownership; Brain and Content services spend only through
U2 ProviderHub (which reserves, dispatches and settles against the Ledger) and
append U1 audit in the same transaction; approvals through ReviewDesk lock rows
in a fixed global order and bind the exact version and content hash; console
pages call U8 view builders which reuse unit read models and return safe DTOs.

### 3. Commerce checkout → signed payment webhook → private delivery

```mermaid
sequenceDiagram
    autonumber
    participant Buyer as Buyer
    participant Buy as /buy/[token]
    participant Checkout as POST /api/buy/[token]/checkout
    participant U6 as u6 commerce service
    participant U4 as u4 approvalGate
    participant RZ as Razorpay
    participant Hook as POST /api/webhooks/payment
    participant U1 as u1 audit
    participant U2 as u2 MediaStore
    participant Owner as Owner browser
    participant Delivery as GET /api/commerce/delivery/[deliveryId]

    Buyer->>Buy: open product page
    Buy->>U4: read approved ReviewItem/Approval preview
    Buyer->>Checkout: pay (same-origin, 6/min)
    Checkout->>U6: createCheckout
    U6->>U4: authorize(sell) + consumeAuthorization
    U6->>RZ: POST /payment_links
    RZ-->>U6: checkoutUrl + providerRef
    U6->>U6: insert Checkout Pending (30 min), audit
    Checkout-->>Buyer: checkoutUrl
    RZ->>Hook: signed payment webhook (raw body)
    Hook->>U6: handlePaymentWebhook
    U6->>U6: verify HMAC, dedupe pay:<event.id>, insert Sale + outbox + audit in one tx
    U6-->>Hook: 200
    Owner->>U6: POST /api/commerce/sales/[saleId]/delivery
    U6->>U2: deliveryLink + media put under project prefix
    U6-->>Owner: delivery id + token
    Buyer->>Delivery: download with token (public, rate-limited)
    Delivery->>U6: validate Delivery state/expiry/count + token
    U6->>U2: fetch bytes, increment download count atomically
    Delivery-->>Buyer: file stream
```

**Text fallback:** the buyer opens `/buy/[token]`, which re-reads the approved
U4 review/approval preview; checkout is public, same-origin and rate-limited,
consumes a single-use U4 sell authorization, creates a Razorpay payment link and
writes only a Pending Checkout row; the provider's signed raw-body payment
webhook verifies HMAC before parsing, dedupes on the event key, and writes Sale,
fact outbox and audit in one transaction; the owner issues a private delivery
through U2 MediaStore (7 days / 5 downloads); the public delivery route validates
state/expiry/count/token and streams the file with an atomic counter.

### 4. Tick orchestration across legacy and new workers

```mermaid
flowchart TD
    S["Scheduler / cron with X-Tick-Token"] --> T["POST /api/tick"]
    T --> L["Legacy clock/tick.ts<br/>heartbeat, sweeps, run, publish, read"]
    T --> U5T["u5 drainInstagramJobs<br/>max 10 jobs / 15 s"]
    T --> U4T["u4 runNextContentRenderJob<br/>up to 5 jobs"]
    T --> U6T["u6 drainCommerceTick<br/><=10 s slice"]
    S --> D1["POST /api/instagram/tick"]
    S --> D2["POST /api/commerce/tick<br/>45 s budget"]
    S --> D3["POST /api/learning/tick<br/>20 projects / 45 s, 10 s each"]
    D1 --> U5J["u5 job drain"]
    D2 --> U6J["checkout expiry, refund reconcile, fact outbox drain, retention sweep"]
    D3 --> U7J["learning_weekly_analysis per eligible project"]
    U5T --> U5J
    U4T --> R["content_render job -> local/Canva/Gemini -> MediaStore"]
    U6T --> U6J
```

**Text fallback:** the main tick runs the legacy clock then reserved slices for
U5 Instagram jobs (max 10 / 15 s), U4 content renders (up to 5), and the U6
commerce tick (≤10 s); U5, U6 and U7 also expose dedicated tick-token routes
with their own budgets; U7 runs bounded weekly analysis for at most 20 eligible
projects with per-project isolation and idempotency by project+week.
