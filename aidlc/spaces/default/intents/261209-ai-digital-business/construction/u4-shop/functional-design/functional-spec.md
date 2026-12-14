# Functional Specification — u4-shop

**Unit purpose:** make the file, take the money the provider confirms, hand the file over, and record what happened — honestly enough that a paid customer never goes empty-handed.

**Stories this unit implements:** US9.1 (checkout delivers the file), US9.2 (a sale with product, amount, buyer reference), US9.3 (PAID, NOT DELIVERED with its fix), US9.4 (a refund moves the sale out).

**What it does not do:** decide what to sell (u3), publish (u2), draw the dashboard (u5). It never charges, confirms or refunds — the provider does.

---

## 1. Handler it registers

| Handler | When | What it does |
|---|---|---|
| `manufacture` | u1's clock fires it for an approved listing | builds the file, checks it, stores it, records the product and its buy link (§2) |

## 2. Workflow — manufacture

1. Read the approved listing: format, title, body, brief, price (owner's or ladder).
2. Build the file in code from the listing's body and brief (a PDF or a template pack), never from a model call.
3. Run u1's guardrail check on the finished product's text. A refusal sets `refused`, holds the listing with the sentence, and stops (BR1.1).
4. Store the file under an unguessable key in the private product bucket; record `fileRef` and `fileBytes`.
5. Verify it can be served: the object exists, is non-empty, and is inside the size rule (BR4.3).
6. Record the product through C6d so the publish path can find its buy link, and so a listing without one is held rather than published.
7. Write one activity line: "made '<title>' at ₹X — it's ready to sell".

## 3. Workflow — checkout and delivery

```
buyer taps the link on the post
  → /go/<token>             records a click-out (BR3.1), then shows the product and price
  → "Pay ₹X"                asks the provider to collect (their hosted page or their SDK)
  → provider confirms       → webhook (verified signature) → sale written
  → delivery created        → the buyer sees the download page with a private link
```

| Step | What is guaranteed | Money fact written |
|---|---|---|
| the click | recorded, attributed to the post, never money | none — a click is never money |
| the payment | only a verified webhook records it; the page never marks anything paid itself | `kind: sale`, `eventId: "sale:" + saleId` |
| the sale row | one per `providerPaymentId`; a replay changes nothing | the same eventId, so a replay writes nothing |
| the delivery | created only after confirmation; a failure leaves `paid_not_delivered` | `kind: delivery`, `eventId: "delivery:" + saleId` — **without this the sale never enters revenue** |
| the link | 72 hours, five downloads, hashed at rest | none |

A refund writes `kind: refund` with `eventId: "refund:" + refundId`. Three events, three facts, and u1's fold turns exactly those three into the number on every screen.

## 4. The four sale states

```mermaid
stateDiagram-v2
    [*] --> paid: verified payment webhook
    paid --> delivered: the file is handed over
    paid --> paid_not_delivered: delivery failed
    paid_not_delivered --> delivered: the owner presses "deliver it now"
    delivered --> refunded: verified refund webhook
    paid_not_delivered --> refunded: verified refund webhook
    delivered --> [*]
    refunded --> [*]
```

`paid_not_delivered` is deliberately **not** a sale: the money arrived, but the customer has nothing. It shows in its own row with one action, and it counts only when delivered.

## 5. Workflow — refund

1. A verified refund webhook arrives naming the payment.
2. Record the refund (idempotent by `providerRefundId`), set the sale to `refunded`.
3. Write one money fact through C7's `publishSaleFact` with `kind: refund`, so the fold and every screen see it at once.
4. One activity line: "refunded ₹X for '<title>'. It's out of this week's sales."

The AI has no path that calls the provider's refund API. There is no button for it, and no function for it (BR2.4).

## 6. Workflow — the download page

| Check | Failure sentence |
|---|---|
| the token hashes to a stored delivery | "This link isn't one I recognise." |
| the sale is delivered | "This order hasn't been delivered yet." |
| not expired | "This link has expired. Ask for a new one." |
| downloads < 5 | "This link has been used five times. Ask for a new one." |

The file is streamed from the private bucket with a short-lived internal signature; the buyer never sees a bucket URL.

## 7. Error handling

| Situation | Behaviour |
|---|---|
| provider webhook signature invalid | refused, recorded, nothing changes |
| duplicate webhook | acknowledged, nothing changes |
| storage unreachable at delivery | `paid_not_delivered`, one action to retry |
| product file missing at download | the page says so, and the Sales screen shows the order as needing attention |
| the provider is down at checkout | the buyer sees one sentence and a retry; no sale is created |
| a refund arrives for an unknown payment | recorded as an orphan with a sentence, never silently dropped |

## 8. What the owner sees

| Screen | Content |
|---|---|
| **Sales** | each sale: product, amount, buyer reference; a separate row for click-outs; **PAID, NOT DELIVERED** at the top with its fix |
| **Buyer page** | product, price, one pay action, then the download page |

Every screen passes the same WCAG 2.1 AA scan as the rest.
