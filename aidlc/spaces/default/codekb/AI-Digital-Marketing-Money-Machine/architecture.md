# Architecture — AI Founder

## System Overview

One Next.js 15 (App Router) deployable, TypeScript throughout, rendered on the
server, with a relational database behind Drizzle ORM. There is no separate worker,
queue service, cache or message broker. The "async" work is a single external
scheduler hitting `POST /api/tick` with a shared secret; everything else is a
server-rendered page or a route handler.

The codebase is organised as **five internal units that share one schema**, each
with its own foundation folder:

| Unit | Folder | Owns |
|---|---|---|
| u1 foundation | `src/db`, `src/foundation/{auth,workspace,queue,rules,facts,clock,chronicle}`, `src/shared` | The account, the queue state machine, guardrails, the fact store and money fold, the clock and its registry, the append-only chronicle |
| u2 voice | `src/foundation/voice` | The Instagram connection, the publish handler, the read handler (comments + reach) |
| u3 mind | `src/foundation/mind` | The daily run, draft checking, the playbook, the weekly read, the stop-loss, the model client, image rendering |
| u4 shop | `src/foundation/shop` | Manufacture, the PDF, the payment provider adapter and signature, the sale, the delivery link, the click-out |
| u5 face | `src/foundation/face`, `src/app` | The dashboard's reads, the export allowlist, ₹/date formatting, the screens |

The units communicate through **registered jobs and ports**, not imports of each
other's internals where it matters:

- u1's clock registry (`foundation/clock/registry.ts`) holds `run`, `missed_run`
  (u3), `publish`, `read` (u2) and `manufacture` (u4). A missing handler is
  `NOT_READY`, which is exactly why u1 can ship alone.
- u1's readiness check asks for the product record and the platform comment id
  through `ReadinessPorts`, with a database implementation supplied today.
- u3 and u4 write only into u1's *public* command surface (`enqueue`,
  `recordProduct`, `hold`, `recordPublishResult`, `pause`) and its fact writers.
  u1 is the only writer of a queue item's state; u4 is the only writer of the
  delivery fact; u2 is the only writer of a `Publication`.

## Architectural Style

**Modular monolith, server-rendered, database-as-coordination.** Evidence:

- One `package.json`, one Next.js app, one `src/`, one schema file
  (`src/db/schema.ts`, 885 lines, every unit's tables declared together).
- A single database handle in a `globalThis` holder; the only engine branch is in
  `src/db/client.ts` (node-postgres in production, PGlite in tests/e2e).
- Coordination through rows and constraints rather than locks in application
  memory: partial unique index for one open attempt, unique `providerPaymentId`,
  unique `weekStart`, unique `eventId` on every fact table, unique index for one
  schedule per item, a `run_lease` row for cross-instance single-flight.
- Server components read; client components only post to route handlers.
- An edge `middleware.ts` does two cheap things (same-origin on writes, cookie
  signature on protected pages) and no database work.

## Component Relationships

```mermaid
flowchart TD
    subgraph Edge
        MW["middleware.ts<br/>origin check + cookie signature"]
    end

    subgraph App["Next.js app src/app"]
        Pages["Server pages<br/>/ /queue /weekly /sales /activity /settings /connection /setup /buy /download"]
        Client["Client components<br/>queue-board, settings-form, run-now, pay-button, signin-form"]
        API["Route handlers<br/>auth, queue, settings, run, tick, connection, plan-change, checkout, deliver, download, go, export, health, webhook/payment, webhook/refund"]
    end

    subgraph U1["u1 foundation"]
        Auth["auth<br/>argon2id, session HMAC, owner brand, rate limit"]
        WS["workspace<br/>niche, cap, pause"]
        Q["queue<br/>states, transitions, decide, take, sweep, readiness, suggestion"]
        R["rules<br/>R1-R7, check at draft/product/publish"]
        F["facts<br/>write, read, fold (money + reach)"]
        C["clock<br/>registry, tick, pending triggers"]
        CH["chronicle<br/>append-only log + heartbeat"]
    end

    subgraph U2["u2 voice"]
        Conn["connection<br/>three states, token lifecycle"]
        Pub["publish handler"]
        Read["read handler<br/>comments + reach"]
        PC["platform client<br/>Instagram Graph"]
        Cred["credentials<br/>AES-256-GCM"]
    end

    subgraph U3["u3 mind"]
        Run["run<br/>pause, budget, angle, drafts, queue"]
        Drafts["drafts<br/>source check, limits, price ladder"]
        Model["model client<br/>OpenAI-compatible, 45s"]
        Img["image<br/>code-drawn JPEG 1080x1350"]
        Wk["weekly read<br/>funnel, proposal, revert"]
        SL["stop-loss"]
        PB["playbook"]
    end

    subgraph U4["u4 shop"]
        Mf["manufacture<br/>PDF + guardrail + store"]
        Del["delivery<br/>token, facts, stream"]
        Pay["checkout + razorpay adapter"]
        Wh["webhooks<br/>HMAC, orphans, reconcile"]
        Lk["links<br/>buy + affiliate click-outs"]
        St["storage<br/>R2 SigV4 or local"]
    end

    subgraph U5["u5 face"]
        Dash["dashboard reads"]
        Fmt["format: rupee, IST, plural"]
        Exp["export allowlist"]
    end

    DB[("Postgres / PGlite<br/>one schema, 34 tables")]
    IG["Instagram Graph API"]
    RZ["Razorpay API"]
    ModelProv["Model provider"]
    Bucket["Cloudflare R2<br/>public images + private products"]

    MW --> Pages
    Pages --> Dash
    Pages --> Wk
    Pages --> U4
    Client --> API
    API --> Auth
    API --> Q
    API --> U3
    API --> U4
    API --> U2

    Dash --> F
    Dash --> CH
    Dash --> WS
    Wk --> F
    Wk --> SL
    Wk --> PB
    Run --> Drafts
    Drafts --> Model
    Drafts --> R
    Drafts --> Q
    Run --> Img
    Img --> Bucket
    Q --> C
    C --> U2
    C --> U3
    C --> U4
    Pub --> PC
    Read --> PC
    PC --> IG
    Pub --> Cred
    Pub --> Q
    Read --> F
    Mf --> St
    St --> Bucket
    Del --> St
    Del --> F
    Pay --> RZ
    Wh --> F
    Wh --> Del
    Lk --> F
    U1 --> DB
    U2 --> DB
    U3 --> DB
    U4 --> DB
    U5 --> DB
```

**Text fallback:** an edge middleware guards pages and writes; server pages read
through u5's dashboard/weekly/sales reads; client components post to route
handlers; routes call u1 (auth, queue, settings), u3 (run, plan-change) and u4
(shop); the clock registry fans out to u2/u3/u4 handlers; u2 talks to Instagram
and encrypts its token; u3 talks to the model provider and stores images in the
public bucket; u4 talks to Razorpay and the private bucket; all units share one
Postgres schema.

## Data Flow

1. **Drafting.** Clock → `run` handler → u3 `runOnce` → pause check → budget check
   (`usage_fact` sums) → one angle (playbook or new) → one model call → parse with
   zod → per-draft completeness + source fetch + C11 draft-moment check →
   `enqueue` (ceiling, duplicate-body, guardrail) → `queue_item` + `decision` +
   `activity_entry`.
2. **Approval.** Owner POSTs `/api/queue` → session row → `OwnerSession` →
   `approve`/`edit`/`reject`/`reapprove`/`resolveUnknown` → a `decision` row and a
   state move in one transaction.
3. **Publishing.** Tick → maintenance sweeps → `peekDue` → readiness → publish
   guardrail on the text that would go out → `beginAttempt` → `takeApproved`
   (single `UPDATE ... RETURNING`) → `recheckAttempt` → `publish` handler →
   text/hashtag/buy-link/image checks → `publication` row `pending` → Graph call →
   C2 `recordPublishResult` → `published` or `held` or `unknown`.
4. **Selling.** Listing approved → `manufacture` trigger → PDF built from the
   listing's words → C11 product-moment check → store → `stat` → `shop_product`
   ready → buy token → `product` row with `buyUrl`. Buyer opens `/go/<token>` →
   click-out fact → `/buy/<token>` → `/api/checkout` → Razorpay payment link.
5. **Money.** Razorpay webhook → size cap → HMAC over raw body → confirmed-payment
   check → `sale` row (unique on `providerPaymentId`) → `deliverSale` → `delivery`
   token (hash only) → `sale` fact, then `delivery` fact → the fold counts revenue.
6. **Reading.** Monday run → `produceWeeklyAnalysis` → facts since the week start →
   `summariseFacts` → weakest gate → measure the last applied change → at most one
   proposal → `enqueue` a `plan_change` → playbook advance → stop-loss `countWeek`
   (may pause) → `weekly_analysis` + `plan_change` rows.

## Key Design Decisions

| Decision | Where | Consequence |
|---|---|---|
| One schema, two engines (Postgres + PGlite) | `src/db/client.ts` | The suite needs no service or credentials; every query must stay inside the Postgres subset both share |
| Queue state machine as data | `queue/transitions.ts` | A test can walk every row; code cannot drift from the table without a failing test |
| The clock calls registered handlers, never a unit | `clock/registry.ts`, `clock/tick.ts` | u1 ships alone; an absent handler is `NOT_READY`, never a crash |
| Owner authority is a branded type | `auth/guard.ts` | A handler inside the tick has no session value to pass; `assertOwner` is the runtime half |
| Fail closed on pause, rules, and outcomes | `clock/tick.ts`, `rules/check.ts`, `voice/publish.ts` | An unreadable state never means "carry on"; an unknown publish is a question, not a retry |
| Money as append-only facts, folded | `facts/write.ts`, `facts/fold.ts` | One number, one place; a screen that computes is a bug |
| The model never supplies price, ids or state | `mind/model/shapes.ts`, `mind/drafts.ts`, `shop/manufacture.ts` | Prompt injection cannot set a price; zod drops unknown fields |
| Live-call refusal by construction | `voice/platform/client.ts`, `mind/model/client.ts`, `shop/provider/razorpay.ts` | No test or CI run can post, charge or spend |
| Two transaction scopes in the tick | `clock/tick.ts` | External calls (run, drain) sit between maintenance and consume; heartbeat is its own statement |
| Hand-rolled JPEG encoder and SigV4 | `mind/image.ts`, `shop/storage.ts` | No native build, no asset pipeline, no SDK; at the cost of 731 and ~340 lines of binary plumbing |

## Improvement Opportunities

- **Tenant key.** Every "exactly one" row (`workspace_settings.primary`,
  `stop_loss_state.primary`, `run_lease.primary`) and every unique index on
  `platform + account_ref` is single-tenant by construction.
- **Job durability.** `/api/tick` is fire-and-forget; a failed publish is recovered
  only by the 15-minute stranded sweep and a human answer. There is no retry queue,
  backoff or dead-letter.
- **Module boundary enforcement.** Unit ownership is documented and tested in
  places but not enforced by lint, package boundaries or database grants.
- **Duplicated constants.** The price ladder exists twice
  (`mind/drafts.ts: PRICE_LADDER_PAISE`, `shop/manufacture.ts: PRICE_LADDER`), and
  the IST offset is redeclared in five modules.
- **Read cost on page load.** `/sales` runs `retryPendingFacts` and
  `reconcilePayments` (an outbound provider call) on every render.
- **In-process single-flight.** `readInFlight` is a module-level boolean, so it
  guards one process only; the run lease is the only cross-instance lock.

## Interaction Diagrams

### 1. Draft → guardrail → queue → approve (the approval boundary)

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
    Clock->>Mind: run handler
    Mind->>Mind: paused? budget? usage facts
    Mind->>Model: one call, 45s, JSON
    Model-->>Mind: drafts + usage
    Mind->>Drafts: completeness, source fetch, limits
    Drafts->>Rules: check at draft moment
    Rules-->>Drafts: allowed or plainReason
    Drafts->>Queue: enqueue accepted drafts
    Queue->>Queue: advisory lock, ceiling, duplicate check, insert
    Queue-->>Mind: queueItemId or refusal
    Mind-->>Clock: run state, counts
    Owner->>Api: approve + scheduledFor
    Api->>Api: session row, requireOwner
    Api->>Queue: approve with OwnerSession
    Queue->>Queue: transition, decision row, item approved
    Api-->>Owner: ok
```

**Text fallback:** the scheduler triggers the tick with a shared secret; the tick
writes a heartbeat, sweeps, reads the pause and calls the registered run handler;
the run checks pause and budget, makes one model call, then checks each draft for
completeness, sources and R1–R7 before enqueueing; the owner later approves with a
time through `/api/queue`, which mints an `OwnerSession` before touching the item.

### 2. Approve → publish → sale → weekly analysis (the money path)

```mermaid
sequenceDiagram
    autonumber
    participant Clock as clock/tick.ts
    participant Q as queue/take.ts
    participant Ready as queue/readiness.ts
    participant Rules as rules/check.ts
    participant Voice as voice/publish.ts
    participant IG as Instagram Graph
    participant Buyer as Buyer
    participant Go as GET /go/token
    participant Checkout as POST /api/checkout
    participant RZ as Razorpay
    participant Hook as POST /api/webhook/payment
    participant Shop as shop/delivery.ts
    participant Facts as facts/write.ts
    participant Fold as facts/fold.ts
    participant Weekly as mind/weekly.ts

    Clock->>Q: peekDue now
    Clock->>Ready: image, buy link, comment, affiliate link
    Clock->>Rules: check at publish moment
    Clock->>Q: beginAttempt, takeApproved, recheckAttempt
    Clock->>Voice: publish handler attemptId + item
    Voice->>Voice: idempotence, connection, text, hashtags, buy link, image HEAD
    Voice->>IG: create container, publish
    IG-->>Voice: platformPostId
    Voice->>Q: recordPublishResult ok
    Buyer->>Go: click a post link
    Go->>Facts: click_out fact
    Go-->>Buyer: 302 to the stored target
    Buyer->>Checkout: token
    Checkout->>RZ: create payment link
    RZ-->>Buyer: provider page
    RZ->>Hook: signed payment webhook
    Hook->>Hook: size cap, HMAC over raw body, confirmed status
    Hook->>Shop: record payment, insert sale if absent
    Shop->>Facts: sale fact then delivery fact
    Shop->>Shop: delivery row, token hash only
    Weekly->>Fold: moneySummary over the week
    Fold-->>Weekly: sales, revenue, refunds, clicks
    Weekly->>Weekly: weakest gate, proposal, stop-loss count
```

**Text fallback:** the tick picks due items, checks readiness and the publish
guardrail, consumes the schedule atomically and calls the publish handler; that
handler proves the text is the approved text, checks hashtags, buy link and image
reachability, then calls the Graph API and reports the outcome. A buyer's click on
`/go/<token>` writes a click-out fact and redirects to the stored target; checkout
asks Razorpay for a payment link; the signed webhook is the only path that creates
a sale, and it hands the file over immediately, writing the sale fact and then the
delivery fact. The Monday weekly read folds those facts into the week's numbers.

### 3. Failure and recovery (held, unknown, paid-not-delivered)

```mermaid
flowchart TD
    A["Approved item reaches its time"] --> B{"Readiness ok?"}
    B -- no --> H["held with one sentence"]
    B -- yes --> C{"Publish guardrail ok?"}
    C -- no --> H
    C -- yes --> D["takeApproved + attempt"]
    D --> E{"Platform call answered?"}
    E -- "yes, posted" --> P["published"]
    E -- "yes, refused" --> H
    E -- "no answer or timeout" --> U["unknown: did it post?"]
    U -- "owner: posted" --> P
    U -- "owner: not posted" --> R["approved again with a new time"]
    U -- "15 min, no answer" --> ST["stranded attempt to unknown"]
    H --> RT["owner re-times: reapprove"]
    RT --> D
    P --> S{"Payment confirmed and file servable?"}
    S -- yes --> M["delivered: sale + delivery facts"]
    S -- no --> PND["paid_not_delivered"]
    PND --> DT["owner taps deliver"]
    DT --> M
    M --> RF{"Refund reported?"}
    RF -- yes --> OUT["refund row, leaves the week total"]
```

**Text fallback:** readiness, guardrail or platform refusals hold the item with a
plain sentence and the owner re-times it; a call that gives no answer becomes
`unknown` and the owner answers "did it post?" rather than the app retrying; a
confirmed payment whose file cannot be served becomes PAID, NOT DELIVERED until
the owner delivers it from `/sales`; a reported refund removes the sale from the
week's total and stops it counting.
