# Business Overview — AI Founder

## What the business is

AI Founder is a single-owner, Instagram-only digital business run by software. The
owner names a niche, and the app does the repeating work of a one-person content
and product business:

1. **Draft** — once a day at 04:00 IST the AI picks one angle and writes up to
   3 posts, 5 replies and 1 product listing, each with a one-sentence reason a
   non-expert can judge.
2. **Guard** — every draft passes seven owner-defined rules (R1–R7) before it can
   be queued; a refusal is dropped, counted, and visible in the activity log.
3. **Ask** — nothing is published without the owner approving it in `/queue`.
4. **Publish** — approved items post to Instagram through the Graph API at the
   time the owner chose.
5. **Sell** — an approved listing becomes a PDF built in code, offered on a public
   buy page, paid through Razorpay, and delivered through a private, expiring,
   download-limited link.
6. **Read** — Monday's `/weekly` read turns the last completed week into five
   funnel numbers, one weakest step, at most one proposed change, and a
   stop-loss check.
7. **Show** — `/` answers "is this working?" money-first, and `/api/export`
   hands the owner every record the app made.

The product is explicitly **not** autonomous in the way the phrase usually
implies: the AI may pause itself, but it can never resume itself, never approve,
never publish an unapproved item, and never issue a refund. The owner's session
is a type-level requirement (`OwnerSession`, branded by a module-private symbol),
not a convention.

## Business domain

- **Creator / solopreneur commerce** in India: Instagram as the only channel,
  digital downloads as the only product, Razorpay as the only payment rail.
- **Currency and locale**: Indian rupees, integer paise everywhere; Indian digit
  grouping (`₹1,09,900`); IST (UTC+05:30) as the business clock for days, weeks,
  the 04:00 run and the Monday read.
- **Budget posture**: the whole system is designed to run on free hosting with a
  one-time tooling budget. The AI has a hard lifetime model-spend ceiling of
  ₹500 (`LIFETIME_CAP_PAISE = 50_000` in `src/foundation/facts/fold.ts`).

## Actors

| Actor | What it is | Authority |
|---|---|---|
| Owner | The single human account | Approves, edits, rejects, re-times, sets the niche and daily cap, pauses/resumes, delivers a paid order, reads reports, exports |
| AI (the "mind") | The daily run | May enqueue drafts, record facts, propose at most one plan change per week, **pause itself** |
| Clock | An external scheduler POSTing `/api/tick` | Expires, marks missed, recovers stranded attempts, applies approved plan changes, starts the run, drains manufacture triggers, publishes, reads the platform |
| Platform (Instagram Graph) | External | Accepts posts/replies, returns comments and insight counts |
| Provider (Razorpay) | External | Collects money, reports payment and refund events by signed webhook |
| Buyer | Anonymous member of the public | Opens `/buy/<token>`, pays on the provider's page, downloads via `/download/<token>` |

## Key business rules encoded in code

- **Approval is mechanical.** Approval stands only while no `edit` or `reject`
  decision follows the latest `approve` (`approvalStanding` in
  `src/foundation/queue/take.ts`). Publishing reads the approved body back and
  refuses if the text changed (`BR2.1`).
- **One queue ceiling.** The eleventh waiting item is refused (`QUEUE_CEILING = 10`,
  serialised with a Postgres advisory lock).
- **Fail closed.** An unreadable pause state means *paused*; a rule-engine error
  means *refused*; an unknown publish outcome means *ask the owner*, never retry.
- **Money is a fact, not a field.** A sale counts only when a `delivery` fact says
  it was delivered and no `refund` fact exists (M1–M5 in `facts/fold.ts`). A paid
  but undelivered order is its own state, `paid_not_delivered`, and never revenue.
- **A click is not money.** `click_out` facts are counted as attention only.
- **The price is code's.** `PRICE_LADDER` (₹99 / ₹199 / ₹299 / ₹499 by format);
  a price the model writes is discarded.
- **The stop-loss.** Four consecutive weeks with no delivered, non-refunded sale
  pauses the AI and offers exactly two choices: change the niche, or stop.
- **Refunds are recorded, never issued.** There is no refund function or call in
  the codebase.

## Product surfaces

| Surface | Business job |
|---|---|
| `/` dashboard | Answers "is this working?" in five seconds, money first |
| `/queue` | The only place anything is approved |
| `/weekly` | Monday's reading, the one proposed change, and the paused screen |
| `/sales` | PAID, NOT DELIVERED first, then delivered sales, then clicks |
| `/activity` | Every automated action, newest first |
| `/settings` | Niche, model block, daily token cap, pause/resume, export |
| `/connection` | The one Instagram link, with three states and no fourth |
| `/setup` | First run: connect, then name the niche |
| `/buy/[token]`, `/download/[token]`, `/go/[token]` | The buyer's path and the public click-out |

## How the business would grow

The code is deliberately a **single deployable of five internal units** (u1
foundation, u2 voice, u3 mind, u4 shop, u5 face) that share one schema and one
Next.js process. That is the correct shape for one owner with one account. It is
also the main constraint on turning this into a much larger multi-project product:
there is exactly one workspace row, one account, one Instagram link, one stop-loss
row and one run lease, and no tenant column anywhere (see
`code-quality-assessment.md`).
