# Business Overview — AI Founder (`ai-founder`)

## What the business is

AI Founder is a single-owner, Instagram-only digital business run by software.
The owner names a niche; the app does the repeating work of a one-person
content and product business:

1. **Research and plan** — source-backed research into demand, competitors and
   gaps; a strategy and creative brief; a weekly reading of the funnel.
2. **Draft** — once a day at 04:00 IST the legacy mind picks one angle and
   drafts up to 3 posts, 5 replies and 1 listing, each with a one-sentence
   reason; the newer content pipeline creates content plans/items, renders
   media locally, and scores them.
3. **Guard** — R1–R7 owner rules (no politics/religion, no guaranteed income,
   no financial advice, no private life of a real person, no unlawful content,
   no unsourced factual claim, concrete sources) run at draft, product and
   publish moments.
4. **Approve** — nothing is published without the owner. The legacy `/queue`
   and the newer ReviewDesk (`/api/review`, `/console/approvals`) are the
   approval surfaces; approvals are bound to a content version and hash via
   single-use authorizations.
5. **Publish** — approved items post to Instagram at the chosen time; uncertain
   outcomes go to owner-visible reconciliation/manual review, never a blind retry.
6. **Sell** — offers become listings, approved listings become products/files
   (legacy shop PDFs or newer commerce deliveries), checkout goes through
   Razorpay, payment is confirmed by a signed raw-body webhook, and delivery is
   a private expiring, download-limited link.
7. **Measure and learn** — metrics facts, playbook patterns, weekly analysis,
   experiments, one proposed plan change per week, failure pivot questions, and
   a stop-loss that can pause the AI but never resume it.
8. **Show** — `/` (legacy dashboard) and `/console` (portfolio/approvals/
   projects/brain/studio/settings) answer "is this working?", money first.

## Business domain

- **Creator / solopreneur commerce in India**: Instagram as the channel, digital
  downloads and affiliate/content deals as products, Razorpay as the payment
  rail, INR in integer paise, IST (UTC+05:30) as the business clock.
- **Budget posture**: free hosting and free-tier services; hard model-spend
  ceilings — lifetime ₹500 (`DEFAULT_PORTFOLIO_LIMIT_MINOR = 50_000`) and
  ₹10/day per project (`DEFAULT_DAILY_LIMIT_MINOR = 1_000`) in
  `src/foundation/ledger/ledger.ts`, and legacy `LIFETIME_CAP_PAISE = 50_000` in
  `src/foundation/facts/fold.ts`.
- **No paid ads / no live calls in tests**: live external calls require explicit
  `INSTAGRAM_LIVE` / `MODEL_LIVE` / `RAZORPAY_LIVE` flags and keys; tests use
  stubs and PGlite.
- **Owner authority is structural**: an `OwnerSession` brand (legacy
  `foundation/auth/guard.ts`, newer `foundation/auth/owner-session.ts`) is
  required for owner actions; the AI/clock cannot hold one.

## Actors

| Actor | What it is | Authority |
|---|---|---|
| Owner | The single human account | Approves/edits/rejects/re-times, sets niche/caps/settings, pauses/resumes (resume owner-only), connects Instagram, manages projects and console actions, delivers orders, reads reports/exports |
| AI / Brain / Mind | Daily run, research, strategy, content drafting | May enqueue drafts, record facts, propose at most one plan change per week, pause itself; cannot approve, publish unapproved content, resume, or issue refunds |
| Clock / scheduler | External caller POSTing tick-token routes | Runs maintenance, due work, job/worker slices (legacy `/api/tick` plus u5/u6/u7 dedicated ticks) |
| Platform | Instagram / Meta Graph API | Accepts publishes/replies/DMs, returns comments and insights by webhook and read APIs |
| Provider | Razorpay | Creates checkout links, reports payment/refund events by signed webhook; app records refunds and never initiates one outside owner-authorized commerce flows |
| Buyer | Anonymous member of the public | Opens `/buy/[token]`, pays on provider page, downloads via private link |
| Console operator (owner) | U8 Console user | Sees portfolio, approvals, project/brain/studio/settings screens; every write requires owner session + same-origin |

## Key business rules encoded in code

- **Approval is mechanical**: legacy approval stands only while no later edit or
  reject decision exists (`approvalStanding` in `foundation/queue/take.ts`); the
  newer ReviewDesk binds an approval to exact `version` and `contentHash`
  (`foundation/content/reviewDesk.ts`) and ApprovalGate issues single-use
  15-minute tuple-bound authorizations (`foundation/content/approvalGate.ts`).
- **Tenancy**: newer units scope every query with `scope(projectId)`
  (`foundation/db/tenancy.ts`); another project's record is `NOT_FOUND`.
- **Fail closed**: unreadable pause means paused; rule-engine error means
  refused; unknown publish outcome means ask the owner; ledger caps hold on
  ambiguity.
- **Money is append-only facts** (legacy) **and a gated ledger** (u2): legacy
  sale counts only with a delivery fact and no refund; newer U2 Ledger reserves
  against both caps before any provider call and settles/releases with proof.
- **A click is not money**; clicks are own `/go` click-outs only.
- **Price is code's**: legacy `PRICE_LADDER` (₹99/₹199/₹299/₹499 by format); a
  model-proposed price is discarded.
- **Refunds are recorded, never issued implicitly**: legacy has no refund call;
  newer commerce consumes an existing U4 console refund authorization and uses a
  durable idempotent state machine.
- **Stop-loss**: four consecutive weeks with no delivered non-refunded sale
  pauses the AI and offers two choices (change niche or stop).
- **Human-in-the-loop everywhere**: approval queue, manual review for ambiguous
  publish/DM outcomes, owner questions for repeated failures.

## Product surfaces

| Surface | Business job |
|---|---|
| `/` (legacy dashboard) | Money first, reach, waiting count, today, embedded Weekly and Sales, Run now |
| `/queue`, `/weekly`, `/sales`, `/activity`, `/settings`, `/connection`, `/setup`, `/signin` | Legacy single-owner screens |
| `/buy/[token]`, `/download/[token]`, `/go/[token]` | Buyer path and public click-out (legacy + U6 commerce fallback/dispatch) |
| `/console`, `/console/approvals`, `/console/projects/[id]`, `/console/projects/[id]/brain`, `/console/projects/[id]/studio`, `/console/settings` | U8 Console: portfolio, approvals, project, research/Brain, content studio, settings |
| `/api/**` | 99 HTTP handlers across legacy and new units (see `api-documentation.md`) |
| `scripts/ops*.mjs` + `.github/workflows/ops-*.yml` | U9 encrypted backup, watch, restore drill, owner-only local restore |

## How the codebase is organised (business view)

Two generations coexist in one deployable:

- **Legacy/retired single-owner foundation** (five units: u1 foundation, u2
  voice, u3 mind, u4 shop, u5 face): `src/db/schema.ts` (34 tables),
  `src/foundation/{auth,workspace,queue,rules,facts,clock,chronicle,voice,mind,shop,face}`,
  legacy pages and `/api/{auth,queue,settings,run,connection,plan-change,checkout,deliver,download,export,webhook,tick}`.
- **Newer project-scoped units u1–u9**: `src/foundation/db` (+ u2–u7 schema
  files, 64 tables total), `audit`, `auth/owner-session`, `session`, `secret`,
  `project`, `connection`, `ledger`, `jobs`, `provider`, `media`, `reconcile`,
  `recovery`, `brain`, `content`, `instagram`, `commerce`, `learning`, `console`,
  `operations`; `/api/projects*`, `/api/jobs`, `/api/brain`, `/api/content`,
  `/api/review`, `/api/instagram*`, `/api/webhooks/*`, `/api/commerce/*`,
  `/api/learning/*`, `/api/console/*`, `/console/**`.

The active feature intent should map its work onto the newer unit stack unless
it deliberately targets legacy screens. See `architecture.md`,
`component-inventory.md` and `code-structure.md` for the technical map, and
`code-quality-assessment.md` for gaps and risks.
