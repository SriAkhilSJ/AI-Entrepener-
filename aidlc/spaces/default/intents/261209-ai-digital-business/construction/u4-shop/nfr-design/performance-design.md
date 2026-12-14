# Performance Design — u4-shop

**Sources:** `../functional-design/functional-spec.md` §2–§7, `../functional-design/rules.md` BR1.1–BR4.4, `nfr-requirements/performance-requirements.md`.

## Traceability IDs

| Inception NFR | Where this design answers it |
|---|---|
| NFR1.1 | `security-design.md` §1–§4 |
| NFR2.1 | §4 (a crash cannot lose an order) |
| NFR3.1 | §1 (checkout and delivery) |
| NFR3.2 | §2 (the Sales screen) |
| NFR3.3 | §3 (provider limits) |
| NFR4.1 | §5 (what is logged) |
| NFR5.1 | §2 (the screens are text-first) |
| NFR6.1 | §6 (cost) |
| NFR7.1 | §7 (retention) |

## 1. Checkout and delivery

| Stage | Bound | Mechanism |
|---|---|---|
| buy page render | 2 s | server-rendered from one row; no provider call on the page |
| create a payment order | 10 s | `AbortSignal.timeout(10_000)`; a failure shows one sentence and a retry |
| webhook → sale → delivery | 3 s | three writes in one transaction, then the fact |
| first byte of the file | 1 s | streamed from R2 through a signed read; no buffering of the whole file |
| manufacture | 60 s typical, 5 min hard stop | the PDF is built in memory, stored once, then the guardrail runs |

**The buyer never waits on the provider for the delivery page.** The page reads the sale row; the provider's confirmation arrived by webhook before the page could be opened.

## 2. The Sales screen

One query per table, from u1's folded facts, plus the attention list from `Sale.state = paid_not_delivered`. At 500 sales that is under 2 s, and the attention list is first in the DOM whether or not it has rows.

## 3. Provider limits

- One payment order per checkout click; a double click reuses the pending order rather than creating a second.
- Webhooks are idempotent by the provider's id, so a retried delivery costs one read and no write.
- No polling. If a webhook never arrives, the owner sees a "checkout started, no confirmation" line on the Sales screen rather than a background poller.

## 4. A crash cannot lose an order

The **sale row, the delivery row and the delivery token** are written in one transaction after the signature check. That is the unit's own data, so one transaction is honest.

The money fact that feeds u1's fold is written immediately after the commit, and the sale row carries `factPending: true` until it succeeds. If that write fails — a transient database error, a restart between the two — the next `read` tick retries every `factPending` sale before doing anything else, and clears the flag.

So the two failure windows are both covered:

| Crash point | Result |
|---|---|
| before the transaction commits | nothing is written; the provider retries the webhook and the second attempt commits it |
| after the commit, before the fact | the sale is `delivered` with `factPending`, and the next tick writes the fact |
| after the fact, before the buyer sees the page | the buyer reopens the link; the delivery exists and streams |

A `paid_not_delivered` sale (the file could not be attached) is not `factPending`: it writes no delivery fact until it is delivered, which is exactly why it never counts as revenue.

## 5. What is logged

| Event | Fields | Never |
|---|---|---|
| `shop.order.created` | productId, amountPaise, providerOrderId | buyer data |
| `shop.sale.recorded` | saleId, productId, amountPaise, delivered | the buyer's contact |
| `shop.delivery.failed` | saleId, reason code | the token, the file key |
| `shop.download` | deliveryId, count | the buyer's address, the token |
| `shop.refund.recorded` | saleId, amountPaise, providerRefundId | — |
| `shop.webhook.rejected` | reason code | the payload |

## 6. Cost

The provider charges per successful payment only. Storage is the private bucket: a 2 MB PDF at 50 sales is 100 MB, well inside the free tier. No email, no SMS, no analytics.

## 7. Retention

Sales, refunds, click-outs, deliveries and their token hashes are kept forever. A delivery's token hash survives its expiry so a replay is still refused a year later.
