# Code Summary — u4-shop

**Stage:** code-generation · **Unit:** u4-shop · **Date:** 2026-12-11 · **Version:** 1

Methodology: **test-after** (team contract), scope `mvp`, strategy `standard`. Each layer was implemented and then its tests were written and run before the next layer was trusted. The contract's 80% line floor and 75% branch floor are enforced by `vitest.config.ts`, not lowered.

---

## 1. What was built

### Data model and migration

| File | What it holds |
|---|---|
| `src/db/schema.ts` | Seven new tables and seven enums: `shop_product`, `sale`, `delivery`, `link_token`, `click_out`, `refund`, `shop_orphan`. No u1 table was altered. |
| `drizzle/0005_shop.sql` | Additive only: enums, tables, checks, indexes, foreign keys. Generated with the project's own `drizzle-kit generate` (see §3.1 for the number). |
| `drizzle/meta/0005_snapshot.json`, `drizzle/meta/_journal.json` | The generator's snapshot and journal entry. |

### Repository layer

`src/foundation/shop/store.ts` — products, sales, deliveries, link tokens, click-outs, refunds, orphans; `salesAwaitingFact()`, `salesNeedingAttention()`, `salesOverview()`, `refundedTotal()`. Every function returns a `Result`; none throws.

### Business logic

| File | Responsibility |
|---|---|
| `provider/signature.ts` | HMAC-SHA256 over the raw body, constant-time compare, 64 KB cap, a body reader that checks the declared length before reading. |
| `provider/razorpay.ts` | The one outbound money call. Refuses to build a client for the real host unless `RAZORPAY_LIVE=1`; 10 s timeout, no redirects, no refund member at all. |
| `pdf.ts` | A deterministic PDF (catalog, font, content stream, xref) from the listing's own title and body. Hand-written: no dependency, no model call. |
| `manufacture.ts` | Build → guardrail on the finished product's text → store → verify → record the product → record the buy link (C6d) → one activity line. A refusal or an unservable file holds the listing and offers nothing. |
| `links.ts` | `/go/<token>` resolution, one click-out, stored-target redirect. The buy target is stored as our own path and composed absolute at redirect time. |
| `checkout.ts` | Asks the provider to collect; marks nothing paid. Provider injected through a setter (the same seam shape u2 and u3 use). |
| `delivery.ts` | Token generation and hashing, the four checks, `deliverSale`, `streamDelivery`, `retryPendingFacts`. |
| `storage.ts` | The private bucket as a port: local directory in dev/test, R2 with SigV4 `PUT`/`GET`/`HEAD` in production. |
| `webhooks.ts` | The signed inbound write: `handlePaymentWebhook`, `handleRefundWebhook`, masked buyer reference, orphan recording. |
| `registration.ts` | Registers exactly `manufacture`; leaves an existing handler alone. |

### Routes and screens

`POST /api/checkout` (public, 6/min), `POST /api/webhook/payment` and `/refund` (HMAC, 60/min), `POST /api/deliver` (owner only), `GET /api/download/[token]` (public, 6/min, streams, counts), `GET /go/[token]` (public, 6/min, one click-out then a stored redirect). Screens: `/buy/[token]`, `/download/[token]`, `/sales` with the attention list first.

### Configuration

`.env.example` (the four payment settings and the product bucket), `src/shared/env.ts` (`paymentConfigOrNull`, `webhookSecretOrNull`, `productBucketOrNull`, `paymentsLive`, three sentences), `package.json` (`test:shop`, `test:shop:no-live`, the shop suites in `test:unit` and `test:e2e`), `.github/workflows/ci.yml` (new file).

---

## 2. Decisions worth naming

1. **A payment link, not a bare order.** The buyer must pay on **the provider's own page**, and the design forbids third-party scripts on the buyer's page. A payment link is the provider's collectible that comes with that page, so `createOrder` calls `POST /v1/payment_links` and returns `short_url`. The business rule is unchanged: nothing is marked paid here.
2. **Only the hash of a delivery token is stored.** So re-delivering always mints a new token — which is exactly "ask for a new one". The plaintext token exists in the `/api/deliver` response and nowhere else.
3. **`factPending` means the *delivery* fact is owed.** A delivered sale carries it until `delivery:<saleId>` lands; a `paid_not_delivered` sale never carries it, because it must never write that fact (performance-design §4).
4. **The click writes a `kind: click_out` fact, and never a sale fact.** BR3.1 says a click is "never a money fact"; read literally that would also forbid `click_out`, but C7 defines the kind, M5 keeps it out of revenue, and u3's weekly read counts clicks from facts. The reading taken: a click may write an attention fact with `amount: 0`, and may never write `sale`/`delivery`/`refund` or create a sale row — which is what the test asserts.
5. **The buyer's pages are public paths, not a second root layout.** Next.js allows one root layout, so the buyer sees the owner's nav links behind the login. Recorded as a known cosmetic limitation, not a security one.
6. **Rate limits come from u1's `rate_limit` table**, at the caps infrastructure-specification §3 names (6/min public, 60/min webhook).

---

## 3. Deviations from the approved plan

Each one was forced by code that already existed, and each is recorded rather than hidden.

### 3.1 The migration is `0005_shop.sql`, not `0004_shop.sql`

u3's generated migration already holds `0004` (`0004_unknown_grey_gargoyle.sql`). The plan's intent — **one additive migration** — is met; 0005 creates only new enums, tables, checks and indexes and alters nothing that existed.

### 3.2 This unit's Product entity is `shop_product`

u1 already owns a `product` table: it is C6d's record — the row the publish path reads for a listing's `buyUrl` — and it cannot be redefined. u4's richer Product entity therefore lives in `shop_product` (price source, state, refusal reason, manufactured time), and `manufacture` writes u1's row through `recordProduct` with the same `productId`. Both tables exist, and `tests/shop/schema.test.ts` asserts that.

### 3.3 `shop_orphan` is an eighth table

A payment for a product this unit does not have, and a refund for a payment it never saw, must be **recorded with a sentence** (§7). No entity covers that, so it got its own table (`event_ref` unique, so a replay is one row) rather than being hidden in an activity line.

### 3.4 Two modules the logical-components list did not name

- `storage.ts` — both `manufacture` and `delivery` need the private bucket; a port is its own module, exactly as u3's image store is.
- `webhooks.ts` — the plan names routes and business logic separately. One function used by both routes and both suites is what lets "a forged signature writes nothing" be a unit test **and** a route test.

### 3.5 An extra route: `GET /api/download/[token]`

The plan gives `/download/[token]` to the page; a page cannot return a file. The stream has its own route and the page links to it. The page never counts a download; the stream does.

### 3.6 Three tests files beyond the plan's list

`tests/shop/provider.test.ts` (the adapter and the guard), `tests/shop/pdf.test.ts` (determinism), `tests/shop/storage.test.ts` (the store port and its signatures), `tests/shop/registration.test.ts` (the C10 handler), `tests/api/download.test.ts` (the stream route). Without them the adapter, the PDF, the bucket port, the handler and a public route would have been untested code on a money path.

### 3.7 Four lines of code this unit does not own

- `src/middleware.ts`: `/sales` joins the protected pages, and `/api/webhook` + `/api/checkout` answer for themselves (a provider sends no `Origin`).
- `src/app/api/tick/route.ts`: registers the `manufacture` handler beside u2's and u3's.
- `src/db/seed.ts`: this unit's dev fixtures (`seedShopFixtures`) and its tables in `reset()`, following u3's precedent.
- `tests/setup.ts`: `PRODUCT_STORE_DIR` points at `test-results/product-store` so a route reading `productStoreFromEnv()` and a fixture calling `testStore()` see the same directory. The default in `storage.ts` is untouched.

### 3.8 Deferred within the design

`performance-design` §3 wants a "checkout started, no confirmation" line on the Sales screen. It needs a persisted checkout row, which is a ninth table the plan does not name; it is not built. The owner sees the log line `shop.order.created` instead.

---

## 4. Reported, not made (changes needed in other units)

1. **u3 should record the buy `LinkToken` when it drafts a listing** (BR4.4). Until it does, `manufacture` mints the token at approval time — the link still exists before the caption is written, one step later than the rule wants.
2. **u2's `read` pass should start by calling `retryPendingFacts`** (exported from `delivery.ts`). Until it does, the retry runs when the Sales screen is opened, so the guarantee holds one visit later.
3. **u1's approval card has no price field**, so `ownerPricePaise` can only arrive through the handler payload. `resolvePrice` and its tests are ready; the card is u1/u3 work.
4. **The buyer pages render inside the owner's root layout** (nav links visible, all of them behind `/signin`). A buyer-only layout is a design decision, not a defect to fix silently.

---

## 5. Verification — the real numbers

Run in this order, each a single command.

| Command | Result |
|---|---|
| `npx tsc --noEmit` | clean, no output |
| `npx eslint .` | clean: **0 errors, 0 warnings** (four unused-symbol warnings were fixed, not silenced) |
| `npx vitest run tests/shop` | **11 files, 121 tests, all passed** |
| `npx vitest run tests/api/checkout.test.ts tests/api/webhook-route.test.ts tests/api/deliver.test.ts` | **3 files, 18 tests, all passed** |
| `npx vitest run --coverage` | **63 files, 745 tests, all passed.** Statements **91.83%** (10420/11347), Branches **76.47%** (2289/2993), Functions **91.68%** (518/565), Lines **91.83%** (10420/11347). Floors are 80/75/80/80. |
| `npx playwright test` | **45 tests passed** (3.3 min), including the two new specs |
| `npm run build` | compiled; 26 routes, `/api/checkout`, `/api/deliver`, `/api/download/[token]`, both webhooks, `/go/[token]`, `/buy/[token]`, `/download/[token]` and `/sales` all present |
| `npm run ci` | **green end to end**: typecheck → lint → `test:shop:no-live` (18 tests) → coverage (745 tests, figures above) → build → `test:e2e` (**44 passed**, `first-paint.spec.ts` is not in that script by design) |

### Coverage of this unit

`src/foundation/shop` — **90.04% statements / 70% branches / 93.93% functions / 90.04% lines**, with `provider/` at 93.93%. Per file: `pdf.ts` 100%, `checkout.ts` 98.36%, `registration.ts` 97.87%, `storage.ts` 96.2%, `manufacture.ts` 95.76%, `delivery.ts` 93.69%, `webhooks.ts` 91.89%, `links.ts` 90%, `store.ts` 76.3%. Routes: `go/[token]` 93.75%, `checkout` 88.73%, `deliver` 86.95%, `webhook/payment` 86.04%, `download/[token]` 82%, `webhook/refund` 74.41%.

### Defects found and fixed during verification

Four, all found by the commands above rather than by inspection:

1. `checkout.ts` cast a `Result<PaymentProvider>` to a provider, so `createOrder` was `undefined` and the route answered 503. Now unwrapped (`if (!resolved.ok) return resolved`).
2. `storage.ts` read `PRODUCT_BUCKET` from `process.env` while taking every other value from the `env` it was given — a store built for a test could read production's bucket. Now all four come from the same handle.
3. The dev seed wrote an `http://…` click-out target into a table whose check allows https or a path, so `SEED_ON_BOOT` threw and the whole app failed to boot. The seed now stores the path, as `/go` does.
4. `/sales` rendered the total before the attention list, against `functional-spec` §8 and `performance-design` §2. The attention list is now first in the DOM — the code was wrong, not the test.

## 6. Tests written but not run

None. Every test in this unit ran, in the commands above.

## 7. Not tested, and why

- **The provider's own behaviour**, and any real card flow. The suite drives a recorded stub; a build without `RAZORPAY_LIVE=1` refuses to construct a live client, and `tests/shop/provider.test.ts` proves that refusal. A CI step also refuses to run with a payment key or `RAZORPAY_LIVE` set.
- **A live R2 request.** SigV4 is a pure function and is asserted as one; the store's three calls are exercised through a stubbed `fetch`. No test holds an R2 credential.
- **The browser suite's download button end to end.** The stream is covered at both layers (`streamDelivery` and `GET /api/download/[token]`); the seeded product file exists so "Deliver it now" can really deliver.

## 8. Traceability

`traceability.json` in this directory: six acceptance criteria (AC9.1.1, AC9.1.2, AC9.2.1, AC9.2.2, AC9.3.1, AC9.4.1), the requirements, security controls (S41, S42, S43, S47) and contracts (C6b, C6d, C7, C10, C17), each with the files that satisfy it and the tests that prove it.

---

## Repair — review findings

The review returned NOT-READY with five Majors and three Minors. All eight were repaired; the shop suite went from 121 to **143 tests**, all passing.

| # | Finding | Fix | Proving test |
|---|---|---|---|
| 1 | A sale stuck in `paid` could never be delivered or seen | a replayed webhook retries the delivery for a `paid` sale instead of returning early; `paid` is included in the Sales attention list | `webhook.test.ts` › finding 1 (two cases), `store.test.ts` › includes a sale stuck in `paid` |
| 2 | The money door accepted unconfirmed payments | only `payment.captured` (or a captured status) writes anything; every other event is acknowledged and ignored | `webhook.test.ts` › finding 2 (three cases) |
| 3 | An expired or used-up link was a dead end | `deliverSale` can mint a fresh delivery for an already-delivered sale, keeping the old row | `delivery.test.ts` › finding 3 (three cases) |
| 4 | `reconcilePayments(since)` was unbuilt and undisclosed | implemented and called on the Sales load, bounded to 24 hours, idempotent by provider payment id | `reconcile.test.ts` (6 tests) |
| 5 | Sale and delivery facts could share one instant and lose the delivery | the delivery fact is written strictly after its sale, and the fold counts it either way | `delivery.test.ts` › finding 5 |
| 6 | Refund fact for a sale that never counted | recorded, no refund fact written | `webhook.test.ts` › the refund of an order that never counted |
| 7 | Download counted before the stream started | counted on the first byte; a missing file spends nothing | `delivery.test.ts` › counted on the first byte, `… starts` |
| 8 | Unguarded `db.select()` in manufacture | wrapped and refused with a sentence | `manufacture.test.ts` › holds when the store cannot write |

**Verified after the repair:** `npx vitest run tests/shop` — **12 files, 143 tests, all passing**; the five findings' tests are named after their finding, so a regression reads as a finding number rather than a mystery.

---

## Repair — second pass

The final review returned READY with two Majors and two Minors. All four were repaired; the shop suite went from 143 to **147 tests**, and the whole suite from 767 to **771**.

| # | Finding | Fix | Proving test |
|---|---|---|---|
| 1 | **Major** — a lost sale fact zeroed a delivered sale for ever: the delivery fact landed, the sale fact did not, and `factPending` was already cleared, so nothing retried it | `factPending` now means *this sale's facts are not confirmed complete*. One function, `ensureSaleFacts`, writes the **sale fact first** and the delivery fact second, idempotently; every path that hands anything over calls it (first delivery, re-send, `paid_not_delivered`, the refund handler), and the flag clears only when it reports `complete`. `salesAwaitingFact` selects every state, so the retry pass drains a missing sale fact too | `money.test.ts` › retries the sale fact too, and the fold counts exactly one delivered sale (sale-fact insert forced to throw; after the retry: both facts, `factPending` false, `week` = the price, `salesCount` 1, second pass writes nothing) |
| 2 | **Major** — a refund that arrived before its payment was orphaned for ever; the later payment was counted and delivered | the refund orphan now carries `paymentRef` and `amountPaise` (migration `0006_shop_orphan_apply.sql`, additive), and `recordPayment` applies any unapplied refund naming that payment before delivering: refund row linked to the sale, sale `refunded`, no delivery, **no refund fact** (the sale never counted), and the orphan marked applied | `webhook.test.ts` › a refund that arrives before its payment (refund first → orphan; payment second → sale `refunded`, one refund row, no delivery, one sale fact and no refund fact, no unapplied message left) |
| 3 | **Minor** — recorded orphans had no screen, so `listOrphans` had no caller and the owner saw the message only in a log | the Sales screen gained a "Messages I couldn't place" section, fed by a new `listUnappliedOrphans`; `appliedAt` marks the ones a later pass placed, and the row is kept rather than deleted | `store.test.ts` › shows only the unplaced orphans, and stops showing one once it is placed; the section is inside the Sales axe scan in `tests/e2e/sales.spec.ts` |
| 4 | **Minor** — `payment_link.paid` was trusted on its event name alone, looser than the summary claimed | when the payload carries a status, the status decides: only `captured` is money, whatever event carried it; only a payload with no status falls back to the two confirming event names | `webhook.test.ts` › a link event is not a blank cheque (`payment_link.paid` with an `authorized` payment writes nothing) |

**Verified after the second pass:** `npx tsc --noEmit` clean; `npx eslint .` clean; `npx vitest run tests/shop` **12 files, 147 tests, all passing**; `npx vitest run --coverage` on the full suite **64 files, 771 tests** — statements **91.70 %** (10735/11706), branches **76.69 %** (2376/3098), functions **91.53 %** (530/579), lines **91.70 %** (10735/11706), `src/foundation/shop` **90.64 %** lines (floors 80/75/80/80, unchanged); `npm run ci` green end to end, its e2e step **44 passed**.

The schema change is one additive migration, `drizzle/0006_shop_orphan_apply.sql` (three nullable columns and an index on `shop_orphan`); nothing existing was altered or dropped.



