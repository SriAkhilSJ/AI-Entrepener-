# AI Founder — the foundation

One owner, one account, one queue, one approval at a time. Five units, one
deployable: the foundation (sign in, the queue, the clock, the record), the
Instagram connection, the daily run and its weekly read, the shop that turns a
listing into money, and the dashboard that shows whether any of it is working.

## What is here

| Screen | What it is for |
|---|---|
| `/` | The dashboard: money first (this week, lifetime, sales, refunded), then reach for seven days with clicks defined, the count waiting for you, today's activity — with the Weekly read and the Sales screen embedded, and one **Run now** button. |
| `/signin` | The owner's door. One account, no sign-up, five attempts a minute. |
| `/setup` | First run: the connection prompt, then the niche. |
| `/queue` | The only place anything is approved. Cards show the AI's reason; Approve opens a time picker; Reject asks for one line. Held, missed, failed and unknown cards offer a recovery control, and an unknown card asks "did it post?". |
| `/activity` | Every automated action, one line each, newest first. |
| `/weekly` | Monday's reading: sales first, the one weakest step, each post's reach, the proposed change, the last change's measured outcome — and, while paused, the two choices. |
| `/sales` | The money screen: **PAID, NOT DELIVERED** first with its one-tap fix, then the delivered sales, then the clicks — counted apart, because a click is never money. |
| `/settings` | The niche, the model block, the daily token cap with this month's usage, and pause/resume. |
| `/buy/[token]` | The buyer's page: the product, the price as text, one pay action. Public, no session. |
| `/download/[token]` | The buyer's file: the order reference, one download button, and one sentence when the link has expired or been used five times. |

Behind them: a queue state machine with an approval rule that a decision log can
prove, R1–R7 guardrails that fail closed, a fact store that accepts one fact per
event id, money folding that never counts an undelivered sale as revenue, and a
clock that takes an approved item exactly once.

## The Instagram connection

`/connection` is the one screen that owns the link to Instagram. Publishing uses
it; nothing else touches it.

**What to paste.** One access token, long and unbroken, from the Instagram
developer dashboard. Surrounding quotes and a leading `Bearer ` are removed for
you. The screen verifies it with one read call before saving: a token Instagram
refuses is never stored, and the screen shows the platform's own reason.

**Where it goes.** Into the database, encrypted with AES-256-GCM under the
server's `TOKEN_ENCRYPTION_KEY`. It is never shown again, never returned by an
API, and never written to a log. **Disconnect** destroys the token and its
expiry; the queue, the activity list and the history are left exactly as they
were.

**When to refresh.** The screen shows the date the token stops working — long-lived
tokens last about 60 days — and asks you to refresh before it. If Instagram
rejects the token early, the state changes to `Needs re-authorisation` and a
banner appears on every screen with a link back here. Nothing posts until you
paste a fresh token, and nothing that was waiting is lost: those items sit in the
queue as held.

**The three words**, and no fourth:

| Word | What it means |
|---|---|
| `Connected` | Approved items post at their time. |
| `Not connected` | Nothing will publish. The queue still fills and still needs your approval. |
| `Needs re-authorisation` | The saved token stopped working. Nothing will publish until you paste a new one; exactly one banner says so, and every other screen keeps working. |

If the connection is down when an item's time arrives, the item is **held** with
"waiting for the Instagram connection" — it is never silently dropped and never
retried on a timer. Once you reconnect, its card offers **Post it now**, which
re-times it to the next tick; your approval still stands.

A server needs `TOKEN_ENCRYPTION_KEY` (32+ random bytes) to store a token, and
`INSTAGRAM_LIVE=1` before it may call Instagram at all. Tests and CI never make a
live call: they use a recorded `fetch` stub, and the client refuses to build a
real one.


## The daily run, the weekly read and the stop-loss

`/weekly` is where the machine explains itself. Three ideas, in plain words.

**The run.** Once a day, at 04:00 IST, the AI picks one angle — either a pattern
the playbook has evidence for, or one new thing it says it is testing — and drafts
from it. It drafts at most 3 posts, 5 replies and 1 listing, each with a reason a
non-owner can judge, and a post never arrives without its image. Anything that
breaks a rule (a prohibited area, a claim with no source you could open, a reply
without the comment it answers) is **dropped and counted**, never queued. The
first thing it checks is whether it is allowed to run at all: paused means no
model call, and a spent daily or lifetime budget means no model call either.

**The weekly read.** Every Monday it reads the last completed week — sales first,
then the one step in the funnel furthest below its own best week, with three
numbers beside it. Sales and the numbers never depend on the model; a model
failure costs the sentence, not the reading. It then proposes **at most one
change** — three options, what to do more of, what to stop, and what would count
as success — and puts it in the queue. Nothing changes what the AI drafts until
you approve it. Next week, if sales fell, that change is reported as a failure
and **Propose the revert** appears beside it; the revert is another queue item,
not something applied behind your back.

**The stop-loss.** Four weeks in a row with no delivered, non-refunded sale and
the AI pauses itself and says so. It can pause itself through the one pause, and
it has no way to resume itself — `resume` is not in its reach at all.

While paused, `/weekly` opens with what was tried, what was spent and what got
attention, and **exactly two choices**:

| Choice | What happens |
|---|---|
| **Change the niche** | The new niche is saved, the pause lifts and the four-week counter goes back to zero — a new niche is a new attempt with the same money. |
| **Stop** | Your one line is recorded and the pause stays. Nothing is deleted, and the same two choices are here if you come back. |

Neither choice publishes anything: drafts still wait in the queue for your
approval.

A server needs `MODEL_API_KEY` and `MODEL_ENDPOINT` for the run to draft; without
them the run records one sentence naming the variable and the app keeps serving.
`SOURCE_ALLOWLIST` is the comma-separated list of hosts a factual claim may cite.
No test constructs a live model client: the suite passes a stub endpoint, and the
client refuses a provider host unless `MODEL_LIVE=1`.

## The shop: the file, the money, the link

`/sales` and the two buyer pages are where a product turns into money. Four ideas.

**Manufacture.** When you approve a listing, the file is built in code from the
listing's own words — never a model call — and the finished product's text runs
through the same R1–R7 guardrail everything else does. A refusal holds the listing
with the sentence and offers nothing; a file that cannot be stored or read back is
held with "the file isn't ready to sell". The price is the one you typed, or the
ladder's rung for the format (₹99 guide, ₹199 ebook, ₹299 prompt pack, ₹499
course); a price the model proposed is discarded. One approved listing makes one
product, and the buy link is recorded once, so the caption can carry the real
address before the post exists.

**The money.** Nothing is delivered before the provider confirms. The confirmation
arrives as a webhook signed with `RAZORPAY_WEBHOOK_SECRET` over the **raw body**; a
signature that does not verify is refused and changes nothing. Each payment id
makes exactly one sale, so the provider may retry as often as it likes.

A confirmed payment is delivered in the same call, or it is **PAID, NOT
DELIVERED** — its own row, at the top of `/sales`, with one action. It is not a
sale until it is delivered, and the delivery fact is not optional: it is what
makes u1's fold count the money, so a screen can never disagree with the
dashboard.

**The link.** 128 bits of randomness, stored only as a hash, good for 72 hours and
five downloads. A wrong token says "This link isn't one I recognise", an expired
one says so, and a used-up one says so. The file streams through the app: the
buyer never sees a bucket URL. A build without `RAZORPAY_LIVE=1` refuses to create
a live order, and no test holds a payment key.

**The refund.** The provider reports it and this app records it: one refund fact,
the sale leaves the week's total, and it stops counting. There is no button, no
function and no code path that asks for money back — that absence is the design.

A server needs `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
and `PRODUCT_BUCKET`. A missing one is one sentence at checkout; the queue, the
weekly read and every screen keep working.

## The dashboard and the export

`/` answers one question in five seconds: is this working? Seven things, in the
order you read them.

**Money first.** This week, lifetime, sales and refunded, straight from the same
fold `/sales` and `/weekly` read. The dashboard **computes nothing** — if two
screens ever disagree about a number, the bug is the screen that computed it.

**Reach, last seven days.** Views, likes, comments, follows, clicks and saves,
account-wide, with one line on screen saying what a click is: *someone who
opened a link in a post*. Clicks are the app's own `/go/` click-outs, never a
platform metric, and the figures come from the last stored snapshot of each post
— the same rule the Weekly read uses. Nothing is measured live when you open the
page.

**Waiting for you**, linking to `/queue`. The number and the queue's own line
come from the same function, so they cannot disagree.

**Today**, one line per action, newest last, with a link to the full log.

**The Weekly read and the Sales screen**, embedded — their own components,
rendered under this request, each in its own `Suspense` boundary so a heavy block
cannot hold up the four above it. Nothing is copied and nothing is re-implemented.

**Run now**, one button. One press is one run, and the answer is one sentence in
the run's own words ("Today's run found nothing worth saying…", "3 drafts waiting
in the queue"). While the AI is paused the button is disabled and says why.

An empty install shows four zeros and one sentence pointing at the queue. A
database that cannot answer shows **one banner and no numbers at all** — a stale
figure dressed as current is worse than an admission. The page is usable inside
three seconds on a phone over mobile data, and the browser suite measures it on a
throttled Fast 3G profile.

**The export** is one action on `/settings`: `GET /api/export` streams
`ai-founder-export-<YYYY-MM-DD>.json` — every queue item and decision, every
sale and refund, every click-out, the whole activity log, the reach snapshots,
the weekly readings and their plan changes. Nothing is filtered by date,
summarised or rounded, and nothing is stored: the file is generated in the
response and kept nowhere. No token, no credential and no card number is in it,
because each table is read through an allowlist of fields rather than a spread of
the row — a column added later does not leak by default.

The dashboard reads one credential: `SESSION_SECRET`, to verify your session.
It reads no Instagram token, no payment key and no model key.

## Running it locally

You need Node 22 or newer. Nothing else — no database service, no Docker.

```bash
npm ci
```

Create `.env.local` from `.env.example` and set at least:

```
DATABASE_DRIVER=pglite
SEED_ON_BOOT=1
SESSION_SECRET=any-long-random-string
TICK_SECRET=any-other-long-random-string
APP_ORIGIN=http://localhost:3000
TOKEN_ENCRYPTION_KEY=any-third-long-random-string
```

`DATABASE_DRIVER=pglite` runs Postgres compiled to WebAssembly, in the app's own
process, and applies the migration from `drizzle/` on first use. With
`SEED_ON_BOOT=1` it also writes the demo fixtures. That is the whole setup for one
person on a laptop, and it is the same schema and the same queries as production.

```bash
npm run dev
```

Then open <http://localhost:3000> and sign in with `owner@example.com` /
`correct-horse-battery` (the seeded fixtures; the seed refuses to run when
`NODE_ENV=production`).

For the real thing, set `DATABASE_DRIVER=postgres` and `DATABASE_URL` to your
Neon or Supabase connection string, then apply the migration:

```bash
npm run db:migrate
```

## The commands

| Command | What it does |
|---|---|
| `npm run dev` | The app, in development. |
| `npm run build` / `npm start` | A production build and its server. |
| `npm run typecheck` | `tsc --noEmit`, strict, with `noUncheckedIndexedAccess`. |
| `npm run lint` | ESLint (Next's rules, plus no raw HTML sinks). |
| `npm test` | The whole unit and integration suite, once. |
| `npm run test:coverage` | The same, with the 80% line-coverage floor enforced. |
| `npm run test:e2e` | The screens in a real browser, with an axe WCAG 2.1 AA scan each, the 3-second budget, and a second empty install for the fresh dashboard. |
| `npm run db:generate` | Regenerate `drizzle/` from `src/db/schema.ts`. |
| `npm run db:migrate` | Apply `drizzle/` to `DATABASE_URL`. |
| `npm run ci` | Everything above that CI runs, in order. |

### The unit-scoped commands

`Build and Test` runs each unit's own command, so this unit's suite is scoped to
its files rather than the whole repository:

```bash
npx vitest run tests/db tests/chronicle tests/facts tests/queue tests/rules tests/clock
npx vitest run tests/auth tests/api
npx playwright test tests/e2e/screens.spec.ts
```

u2-voice's own command, with the platform stubbed and never called:

```bash
npx vitest run tests/voice tests/security
npx vitest run tests/api/connection.test.ts tests/api/queue-actions.test.ts
npx playwright test tests/e2e/connection.spec.ts tests/e2e/disconnected.spec.ts
```

u3-mind's own command, with the model stubbed and never called:

```bash
npx vitest run tests/mind
npx vitest run tests/api/run.test.ts tests/api/plan-change.test.ts
npx playwright test tests/e2e/weekly.spec.ts tests/e2e/paused.spec.ts
```

u4-shop's own command, with the provider stubbed and never called:

```bash
npx vitest run tests/shop
npx vitest run tests/api/checkout.test.ts tests/api/webhook-route.test.ts tests/api/deliver.test.ts
npx playwright test tests/e2e/buy.spec.ts tests/e2e/sales.spec.ts
```

u5-face's own command, with both installs the browser suite needs:

```bash
npx vitest run tests/face
npx vitest run tests/api/run-from-dashboard.test.ts tests/api/export.test.ts
npx playwright test tests/e2e/dashboard.spec.ts tests/e2e/dashboard-empty.spec.ts
```

`dashboard-empty.spec.ts` runs against a **second server** on port 3101 with
`SEED_EMPTY_INSTALL=1` — the account and the workspace and no facts — because a
fresh dashboard is a state the seeded server cannot produce. That server writes
its build into `coverage/.next-e2e-empty` (`NEXT_DIST_DIR`) so two dev servers
never share a directory.

## The foundation's read-out and backup (u1)

Three plain things the foundation unit adds, and no screen for any of them.

**"What is in the store?"** Run this:

```bash
npm run ops -- status
```

It prints every project with its lifecycle state and the reason for it, whether its
Instagram account is connected (and which account), and the last 20 things that
happened to it — newest first. It only reads: there is no write anywhere in
`scripts/ops.mjs`, so running it cannot change the store. With no `DATABASE_URL`
set it says so and exits rather than printing an empty list that looks like "no
projects".

**Backing up.** A snapshot is one JSON file with every project record — the project,
its settings, its state, its connection, its saved credentials (still encrypted) and
its whole history — plus a fingerprint of those exact bytes. Export it by calling
`exportSnapshot(db)` and writing the `payload` to a file beside the `checksum`:

```ts
import { exportSnapshot } from './src/foundation/recovery/snapshot';
const snapshot = await exportSnapshot(db);       // { checksum, payload }
await writeFile('u1-snapshot.json', snapshot.payload);
await writeFile('u1-snapshot.sha256', snapshot.checksum);
```

**Restoring.** Read both files back, hand them over, and the checksum is checked
*before* anything is written:

```ts
import { importSnapshot } from './src/foundation/recovery/snapshot';
const snapshot = { payload: await readFile('u1-snapshot.json', 'utf8'), checksum: await readFile('u1-snapshot.sha256', 'utf8') };
await importSnapshot(db, snapshot);              // throws SnapshotCorrupt if the file changed
```

If one byte of the file changed, nothing at all is applied and the store is left
exactly as it was. If it restores, every record comes back with the same id it had,
and one extra line is added to the audit saying a snapshot was restored and which
one. Two things it does not bring back, on purpose: logins (sign in again) and a
decrypted credential (the file holds the encrypted value, so restoring needs the
same `DATA_KEY_V1` the backup was taken under).

## The runtime: jobs, providers, money and media (u2)

This unit ships the machine that spends money safely and stores files; it has no
screens of its own.

**The Ledger.** Every provider call reserves against two caps first — the
portfolio lifetime cap (₹500 by default) and one project-day cap per IST day
(₹10 by default). Both rows move in one transaction or neither moves. A call
returns a settled actual, which is booked once; an actual above the reservation
records an overage and pauses new reserves until the owner acknowledges it, and
above 1.5× writes a hard-limit audit entry. A settled or released operation is
never charged twice, a release needs proof (pre-send failure or provider
confirmation), and an expired hold is returned once. A reservation's window is
`capabilityTimeout × (maxAttempts + 1) + 5 min`.

**The reconciliation sweep.** `sweepReconcile` (and `createReconciler(...).run()`)
in `src/foundation/reconcile/sweep.ts` revisits operations past their window and
released operations inside 24 hours in batches of 100, one transaction per batch.
A usage record settles the operation (a released operation becomes a
`correctsRelease` Settlement); a provider-confirmed non-charge releases it with
proof; an unreadable cost opens a `MoneyException` and an `OpsHold` against both
caps, which blocks new reserves for that project until the owner resolves it.
Settling an operation with an open exception closes the exception and releases
the hold in the same transaction.

**The provider hub.** `createProviderHub` selects the best-scoring configured
provider (scores older than 30 days are ignored, equal top scores choose the
cheapest that fits the ceiling, and an estimate over the ceiling returns
`QUALITY_BELOW_TARGET` rather than silently downgrading), reserves, writes the
Operation row before the network call, dispatches with the provider's own hard
limit, and settles or releases. The key travels only in the `Authorization`
header and never appears in a log.

**Jobs.** `enqueue`, `getJobStatus`, `claimNext` and `runNext` give one worker per
job with `FOR UPDATE SKIP LOCKED`, lease expiry, three attempts, jittered retry,
no retry on a permanent error, and a timeout. `POST /api/jobs` enqueues a
validated job and `GET /api/jobs?projectId=…&jobId=…` reads its status, owner
and project scoped.

**Media.** `put`, `get`, `delete` and `deliveryLink` are project scoped: another
project's media is `NotFound`. A delivery link is an HMAC token good for 7 days
and 5 downloads, with a conditional counter so two concurrent reads at the last
download let exactly one through. Tests inject an in-memory storage adapter; the
production Supabase adapter is a named `TODO` stub configured by `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_MEDIA_BUCKET`.

**Ops cost lines.** `npm run ops -- status` now prints the u2-runtime cost lines
after the projects: both cap rows (`cap portfolio: limit … spent … reserved …`
and one per project-day), any open money exception as a `!! open money exception`
line, and the last 20 provider calls with provider, model, state and actual cost
(`unsettled` until a Settlement exists). The read-out is SELECT-only and reads no
secret value.

u2-runtime's own commands:

```bash
npx vitest run tests/jobs tests/ledger tests/provider tests/media tests/reconcile
npx vitest run tests/api/u2-jobs.test.ts tests/ops/u2-status.test.ts
```

## The Brain: research, strategy and grounded answers (u3)

The U3 Brain adds sourced research, a strategy with a C8-shaped creative brief,
and the grounded "ask the Brain" answer path. Migration `0008_u3_brain.sql` adds
seven additive tables (`research_report`, `opportunity`, `affiliate_candidate`,
`source`, `strategy`, `creative_brief`, `decision_record`).

- Every search and reasoning call goes through U2's `ProviderHub.complete` with
  an `operationRef`; U3 never calls a provider directly.
- Research keeps only sourced claims. A claim without an allowed source URL,
  title and accessedAt is dropped and audited. Each `Source` carries the
  provider/model of the call that fetched it. A report keeps the first
  successful call's provider/model pair, immutable at the repository and
  database boundary (BEFORE UPDATE trigger), and lists every distinct
  provider/model pair with its search count in `contributors`.
- An incomplete report stores `missingSections` naming every empty section and
  a non-empty `failureReason`; a strategy can only be built from a Complete
  report with at least two alternatives and fetched sources.
- Answers read at most three newest reports, the latest strategy and metrics
  through the C7 `MetricsPort` port for a rolling seven days. The deterministic
  grounding check (`checkGrounding`) refuses or rewrites ungrounded claims and
  answers "not measured yet" or "temporarily unavailable" when metrics are not
  measured, never a number. `MetricsPort` is defined in
  `src/foundation/brain/metricsPort.ts` until U7 ships the reader; the default
  port honestly reports `measured: false`.
- Decision records hold one shaped `proposedChange`; a niche change is stored
  only as a proposal. U3 never writes the project niche or a `PlanChange`.
- Route: `src/app/api/brain/route.ts` (`POST` with action `research` or `ask`,
  `GET` latest report and strategy), guarded by owner session and project
  ownership; another project's record is `NOT_FOUND`. All brain writes that
  need an audit entry append one.

u3-brain's own command:

```bash
npx vitest run tests/brain tests/api/u3-brain.test.ts
```

## The content pipeline: plans, rendering, review and authorization (u4-content)

The U4 Content unit turns a strategy into approved, hash-bound content without
publishing anything itself. Migration `0009_u4_content.sql` adds seven additive
tables (`content_plan`, `content_item`, `render_job`, `content_evaluation`,
`review_item`, `approval`, `authorization`). It ships no screens and never calls
Instagram, a payment provider, a DM sender or any paid service.

- **Plans and items.** A project-scoped content plan holds an objective, up to
  50 pillars, 30 calendar entries and campaigns. A content item carries its
  format (`single_image`, `carousel` or `reel`), caption, media and version;
  affiliate items require the disclosure on caption line 1. Every item
  version is bound to a canonical `contentHash` computed by
  `src/shared/contracts/v1.ts` (`publish:v1`, `dm:v1`, `refund:` and generic
  review hashes) with sorted keys, media sorted by `order`, optional fields
  omitted when absent and `single_image -> image` mapped for C10.
- **Deterministic local rendering.** `src/foundation/content/renderer.ts`
  produces real 1080x1080 PNG slides for images and carousels and a real
  Reel-compatible 1080x1920 H.264/AVC (`avc1`) MP4 through the free bundled
  `h264-mp4-encoder` WASM package — never an animated GIF or a script/URL.
  Rendering runs as a U2 job (`content_render`): Canva is used only when its
  seam reports healthy and any Canva failure falls back to the local renderer;
  Gemini Omni requires owner-approved budget and goes through `ProviderHub`.
  Media is stored only through U2's `MediaStore` under the project prefix.
- **Evaluation gate.** `src/foundation/content/evaluator.ts` makes one
  `ProviderHub.complete` `reasoning` call and scores `hook`, `relevance`,
  `brand`, `quality` and `cta` (0..1, rubric threshold 0.6). Only a passed
  evaluation for the current version and hash lets an item enter review; a
  failure stores `failureReasons` and leaves the item Draft.
- **ReviewDesk.** `src/foundation/content/reviewDesk.ts` is the owner's single
  cross-project queue (keyset cursor, max 50 per page). Submit requires a
  passed evaluation, valid disclosure and a complete preview under 200 KB.
  Approve binds the exact `version` and `contentHash`; Edit increments the
  version, recomputes the hash, invalidates active approvals and returns the
  item to Waiting; Reject needs one line of reason and feeds the next redraft
  query. Pausing a project holds waiting and approved-unscheduled items;
  resuming returns held approved-unscheduled items to Waiting with their
  approval invalidated.
- **ApprovalGate.** `src/foundation/content/approvalGate.ts` issues single-use
  15-minute Authorizations bound to the exact tuple
  `(projectId, approvalId, contentHash, action, subjectId, version, amountMinor)`
  and revalidates everything after locks on consume. Every U4 decision
  transaction locks in one global order — `lifecycle_state -> content_item ->
  review_item -> approval -> authorization` — and a deadlock/serialization
  retry restarts the whole transaction and revalidates from scratch.
- **Owner-only routes.** `POST /api/content` (`create_plan`, `create_item`,
  `render`, `evaluate`, `submit`) and `GET /api/content?projectId=...` expose
  the content pipeline; `GET /api/review` and `POST /api/review` (`approve`,
  `reject`, `edit`) expose the queue and decisions. Both use the shared owner
  guard with same-origin writes, strict Zod bodies and project ownership
  checks; another owner's project or item is `NotFound`. Every mutation
  appends a U1 audit entry in the same transaction, and logs carry ids, codes,
  counts and hashes only — never captions, DM text, preview bodies, media
  bytes or provider keys.

u4-content's own command, with ProviderHub, Canva and the renderer stubbed and
never called live:

```bash
npx vitest run tests/content tests/api/u4-content.test.ts
```

## How it is put together

```
src/
  shared/       Result and Failure, plain messages, the redacting logger, zod schemas
  db/           schema, one handle for two engines, the index register, the seed
  foundation/
    auth/       password (argon2id), session, rate limit, the owner boundary
    workspace/  niche, model block, token cap, pause
    queue/      states, the transition table, decisions, readiness, attempts, sweeps
    rules/      R1–R7 and the one check, three moments
    facts/      writers, readers, money folding
    clock/      the registry, the tick, pending triggers
    chronicle/  append-only log and heartbeat
    voice/      the Instagram connection, the publish handler, the read handler
    mind/       the run, the drafts, the model client, the weekly read, the playbook, the stop-loss
    shop/       manufacture, the PDF, the provider adapter and its signature, the sale, the delivery link, the click-out, the Sales screen's rows
    face/       the dashboard's four reads, the export's allowlist, and ₹ in one place
  app/          the routes and the screens, the buyer's pages included
  ui/           four components and the design tokens
drizzle/        the generated migrations
tests/          the suite, by layer
```

Two rules the code keeps: **the queue is the only writer of a queue item's
state**, and **the clock calls registered handlers, never a unit** — which is why
this unit ships alone and still signs in, queues and approves. A third joins them
in u4: **no screen computes its own total** — `/sales` and the dashboard both read
u1's fold.

### Two engines, one schema

Production is Postgres through `pg`. Tests are PGlite (Postgres in WebAssembly)
through `drizzle-orm/pglite`, so the suite needs no service and no credentials.
`src/db/client.ts` holds the only branch between them; `setDb` is the one testing
seam. This is recorded as a deviation in the unit's `code-summary.md`.

## What each unit does not do

Manufacturing a product and the shop belong to u4, which is `foundation/shop`,
`/sales` and the buyer's pages. Publishing and reading the platform belong to u2,
which is what `/connection`, `foundation/voice` and its two registered handlers
are. Drafting belongs to u3, which is `foundation/mind`, `/weekly`, and its two
registered handlers (`run` and `missed_run`). With no handler registered, the
clock reports "that part isn't ready yet" and nothing runs. The dashboard belongs
to u5, which is `foundation/face`, `/`, the export on `/settings` and the
`/api/export` route — and which renders the other units' screens without
re-implementing one of them.

## Built beyond the approved design

u4-shop was built from its approved plan, and a few things had to be added or
named differently because the code that already existed would not allow the plan's
wording. Each one is a deliberate, recorded deviation — `code-summary.md` holds the
reasoning:

- **`shop_product`, not `product`.** u1 already owns a `product` table for C6d's
  published record (the row the publish path reads for a listing's `buyUrl`). The
  unit's richer Product entity therefore lives in `shop_product`, and `manufacture`
  writes u1's row through `recordProduct` with the same `productId`. Both tables
  exist; a test asserts it.
- **`0005_shop.sql`, not `0004_shop.sql`.** u3's generated migration already holds
  `0004`. The plan's intent — one additive migration — is met; 0005 creates only
  enums, six tables, one orphan table and their indexes.
- **`shop_orphan`.** A payment for a product this unit does not have, or a refund
  for a payment it never saw, has to be recorded somewhere with a sentence (§7).
  No entity covers it, so it got its own table rather than being invented in an
  activity line.
- **`storage.ts`.** The private bucket is a port with two implementations, exactly
  as u3's image store is; `manufacture` and `delivery` both need it, so it is its
  own module rather than a function inside one of them.
- **`webhooks.ts`.** The plan named routes and business logic separately. The signed
  inbound write is one function used by both routes and both of their suites — that
  is what lets "a forged signature writes nothing" be a unit test *and* a route test.
- **`GET /api/download/[token]`.** The plan's route list gives `/download/[token]`
  to the page; a page cannot return a file, so the stream has its own route and the
  page links to it.
- **A four-line change to code this unit does not own.** `src/middleware.ts` now
  protects `/sales` and lets `/api/webhook` and `/api/checkout` answer for
  themselves (a provider sends no `Origin`); `src/app/api/tick/route.ts` registers
  the `manufacture` handler beside u2's and u3's; `src/db/seed.ts` gained this
  unit's dev fixtures and its tables in `reset()`. Without these the unit could not
  work in the running app at all.

Two things this unit needs from elsewhere, reported rather than made:

- **u3 should record the buy `LinkToken` when it drafts a listing** (BR4.4). Until
  it does, `manufacture` makes the token at approval time and records it, so the
  link still exists before the caption is written — one step later than the rule
  wants.
- **u2's `read` pass should start by calling `retryPendingFacts`.** The function is
  built and tested; until the read tick calls it, the retry runs when the Sales
  screen is opened instead. The guarantee holds either way, one visit later.

## Built beyond the approved design — u5-face

The last unit reads what the other four wrote, so its additions are small and all
of them are in `code-summary.md`:

- **One read added to u1's fold: `reachSummary`.** The rule for this unit is that
  it renders numbers and never makes them, and the dashboard's six reach figures
  did not exist anywhere else. The fold lives in `foundation/facts/fold.ts` beside
  `moneySummary`, uses u3's own snapshot rule (newest per post in the window), and
  counts clicks from u4's click-outs — so the dashboard and the Weekly read cannot
  disagree in method.
- **A second browser install.** A fresh dashboard — four zeros and one sentence —
  is a real state the seeded e2e server cannot produce, and an install with no
  account cannot be signed into. `SEED_EMPTY_INSTALL=1` stops the seed after the
  account and the workspace, and `playwright.config.ts` runs that server on 3101
  with its own `distDir` for the one spec that needs it.
- **The export route is its own file; the run route gained one rule.** `GET /api/export`
  is new. `POST /api/run` already existed from u3 with the owner check and a
  single-flight guard (two presses together are one run), so this unit first added
  only the button and a contract test — and then the review's finding added the
  limit the security design asks for: **one manual run a minute**, counted only
  when a press would actually start something, so a run already in flight never
  spends the next minute's one press.
- **A five-line fix in u4's component.** The "Delivered — the buyer's link is ready
  here" message was rendered inside the order row, and the refresh that follows a
  delivery removes that row: the message and the one-time download link went with
  it. The message now renders beside the list and outlives the row.
- **No queue cap on the waiting block.** The design's `WaitingBlock` takes a cap;
  nothing in the queue or the workspace sets one, so the block shows the count and
  links to `/queue` instead of inventing a threshold.

## The Instagram unit: publish, webhooks, insights and DMs (u5-instagram)

U5 is the only Instagram caller and owns `InsightSnapshot`. Migration
`0010_u5_instagram.sql` adds six additive tables with an `instagram_` prefix
(`instagram_publication`, `instagram_insight_snapshot`, `instagram_comment`,
`instagram_conversation`, `instagram_dm_message`, `instagram_webhook_event`)
because the retired foundation already owns `publication` and `comment`.

- **Publish after approval.** `src/foundation/instagram/publication.ts` checks
  the U4 approved version/content hash, recomputes the C10 publish hash with the
  shared `contracts/v1` helpers, writes a Pending intent + `instagram_publish`
  job, and consumes a fresh single-use U4 authorization on the call edge. A
  Publication binds `reviewItemId + version + contentHash`; the partial unique
  index `(project_id, platform_post_id) WHERE platform_post_id IS NOT NULL`
  prevents one provider post being claimed twice.
- **Reconciliation, never blind resend.** Timeout/network/5xx/unknown outcomes
  call the explicit C10 `listRecentMedia` / `listRecentMessages` reads using only
  provider-returned fields (local markers are never embedded in captions or
  messages). A unique unclaimed match records Published/Sent; failed/incomplete/
  visibility-limited listings stay Reconciling; multiple/claimed matches or
  complete listings with nothing found enter owner-visible `ManualReview`
  (`RECONCILIATION_AMBIGUOUS` / `OUTCOME_UNKNOWN`) with recovery instructions.
  `ManualReview` is never auto-resent; the owner confirms the existing provider
  item (no call) or explicitly starts a new attempt through an atomic
  state-conditional claim (only one concurrent request wins, consumes a fresh
  authorization and enqueues one job). Meta's DM API exposes only the 20 most
  recent messages in a conversation; the message listing uses page limit 20.
- **Webhooks and DMs.** `POST /api/webhooks/instagram` verifies raw-body
  HMAC-SHA256 (`X-Hub-Signature-256`) before any write; 401 signature failures
  and 404 unknown accounts are audited as portfolio-level security events with no
  domain rows. `providerEventId` is a deterministic event key over the account,
  field, object id, verb/action, time and canonical value, so distinct later
  events for the same object are processed while identical replays are
  acknowledged as duplicates with `ON CONFLICT DO NOTHING`. Comments/mentions
  and inbound DMs are stored project-scoped; comment replies are never automatic.
  DM replies require an approved `dm_reply` review item, the full DM hash and the
  conversation's open 24-hour window checked again at send time.
- **Insights and jobs.** Native account/media insights stay separate by level and
  source (`instagram_native_insight` / `instagram_story_link_click`); own `/go`
  clicks remain U6 ClickOut facts. A deterministic `dedupeKey` makes repeated
  pulls idempotent, metrics are stored in chunks of at most 500 rows, and C7
  `MetricsPort.recordFact` facts carry deterministic factIds and no PII.
  `POST /api/instagram/tick` drains U5 jobs (max 10 jobs / 15 s claim cutoff) and
  `POST /api/tick` runs that U5 slice before the U4 render drain.
- **Tests and no live calls.** `npx vitest run tests/instagram tests/api/u5-instagram.test.ts tests/api/u5-webhook.test.ts tests/api/u5-tick.test.ts`
  covers schema/constraints, connection guard, C10/C12 adapter mapping, publish/
  DM flows, reconciliation/ManualReview, concurrency-safe claims, log/PII shape,
  10,000-row insight fixture, RBAC/CSRF routes and webhook ingress with a stubbed
  `InstagramClient` and test app secret; no live Instagram/Meta call is made.

## The commerce unit: listings, checkout, delivery, refunds, privacy (u6-commerce)

U6 is the commerce and customer-data unit. Migration `0011_u6_commerce.sql` adds
fifteen additive `commerce_`-prefixed tables (offers, listings, affiliate links,
click-outs, buyers, checkouts, sales, deliveries, durable refunds, commission
imports, content deals, retention policies, data requests, webhook events and the
transactional C7 fact outbox); retired tables (`sale`, `refund`, `delivery`,
`click_out`, `publication`, `comment`) are untouched.

- **Listings and public preview.** `src/foundation/commerce/listing.ts` creates
  and edits listings, submits the listing preview to U4 ReviewDesk, and re-reads
  the U4 ReviewItem/Approval accessors on every public preview and checkout.
  `/buy/[token]` renders the U6 approved preview (title, price, what the buyer
  receives, real `/buy/<id>` checkout path) and keeps the retired-shop buy page
  as a fallback for legacy tokens. U6 never approves a ReviewItem itself.
- **Checkout and signed sale confirmation.** `POST /api/buy/<token>/checkout`
  is public, same-origin and rate-limited; it requests and consumes a
  single-use U4 sell authorization before C11 `createCheckout`, writes only a
  Checkout `Pending` row (30-minute expiry) and never a Sale. `POST
  /api/webhooks/payment` is public; raw-body HMAC-SHA256 runs before parsing,
  deterministic `pay:<event.id>` dedupe is written in the same transaction as the
  Sale/outbox/audit, and 401/400/404 refusals are audited as portfolio events.
- **Private delivery.** Owner `POST /api/commerce/sales/<saleId>/delivery` issues
  one 7-day / 5-download delivery through U2 MediaStore (60 s timeout -> 503
  `DELIVERY_UNAVAILABLE`, no mutation); public `GET
  /api/commerce/delivery/<deliveryId>?t=<token>` serves the file with atomic
  counters and refuses expired/exhausted/revoked/invalid tokens.
- **Durable refunds.** Refunds consume only an existing U4 console
  `authorizeRefund` authorization (`getAuthorization` + `consumeAuthorization`;
  U6 never mints one). The durable operation row is committed as `Requested`
  with stable `operation_key = "u6r-" + refundId` before auth/provider, claimed
  `Dispatching` by a conditional single-row update before the provider call,
  and reconciled read-only through Razorpay `GET /v1/refunds/{refundRef}` or the
  payment refund-list exact `receipt`+payment+amount+currency match. `NotFound`
  never auto-releases: only explicit owner `confirm_not_refunded` after a fresh
  NotFound does, via `POST /api/commerce/refunds/<refundId>/resolve`
  (`check` / `confirm_refund` / `confirm_not_refunded`).
- **Affiliate links, clicks, commissions, deals.** Affiliate tokens are CSPRNG
  base64url values; `/go/[token]` dispatches U6 active links first (302 stored
  target, ClickOut + Pending outbox click in one transaction, query ignored) and
  falls through to the retired `openLink` for legacy tokens. Commission imports
  are validated/deduped in <=500-row chunks with deterministic confirmed
  commission outbox facts. Content deals enforce deliverables approval and
  explicit owner payment confirmation with no automated invoice.
- **Privacy and retention.** Owner `/api/commerce/privacy/policies` and
  `/api/commerce/privacy/requests` manage per-data-type retention and named
  format (`json`/`csv`) export/deletion; export payloads are returned only to
  the owner and never logged, deletion anonymizes Buyer contact fields and
  revokes deliveries while retaining minimized financial rows. The retention
  sweep clears aged `buyer_contact`/`click_meta`/delivery metadata and never
  hard-deletes sale/refund financial rows; U5-owned data types are exported via
  `getRetentionPolicy`.
- **C7 outbox and tick.** Facts are enqueued in the same transaction as the
  domain write and drained asynchronously (`<=200` facts, 40 s cutoff, C7 abort
  `min(5 s, 45 s - elapsed)`). `POST /api/commerce/tick` is tick-token guarded
  with `maxDuration = 60` and a 45 s budget (checkout expiry, refund reconcile,
  fact drain, retention sweep); `POST /api/tick` runs the U6 reserved slice
  (`<=10 s`) after the U5/U4 slices and keeps existing response keys.
- **Config, hosting and secrets.** Payment credentials are read only from server
  env: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
  (rotate by updating the server env and the Razorpay webhook secret together;
  never commit secrets). No new npm dependency, service, queue, object store or
  paid hosting is added. Production v1 is pinned to a Render free web service
  with a free keep-alive ping; Vercel Hobby is previews only.
- **Tests and no live calls.** `npx vitest run tests/commerce tests/api/u6-commerce.test.ts tests/api/u6-webhook.test.ts tests/api/u6-public.test.ts tests/api/u6-tick.test.ts`
  covers schema, repository, C11 adapter (mocked fetch), listing/U4 binding,
  checkout, webhook, delivery, durable refund recovery, affiliate, commission,
  deal, privacy, retention, outbox, tick, NFR verification, owner routes and
  public surfaces with stub `PaymentClient`/`MediaStore`/`MetricsPort` seams and
  a test webhook secret; no live payment/Instagram/Meta call is made.
