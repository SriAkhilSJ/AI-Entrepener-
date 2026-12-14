# Security Design — u4-shop

Two things are held here: money that has already left a buyer, and the minimum of that buyer's data needed to hand over a file.

## 1. The webhook is the only door

```
provider → POST /api/webhook/payment   signature header + raw body
         → verify HMAC with RAZORPAY_WEBHOOK_SECRET over the raw bytes
         → reject on mismatch (401), record the rejection, change nothing
         → parse, look up the product, write sale + delivery + fact in one transaction
```

| Control | Design |
|---|---|
| signature | HMAC over the **raw body**, compared in constant time |
| replay | one row per `providerPaymentId`; a second delivery writes nothing |
| unknown product | recorded as an orphan with a sentence, never a silent accept |
| size | the body is capped at 64 KB before parsing |

There is exactly **one signed inbound write** and **one unauthenticated public write**, and they are different in kind:

| Inbound write | Auth | What it may do |
|---|---|---|
| `POST /api/webhook/payment`, `…/refund` | HMAC over the raw body | write a sale, a delivery, a refund and their facts |
| `GET /go/<token>` | the token itself, rate-limited per address (S47) | write **one click-out and nothing else** — never money, never a delivery, never a sale |

The click-out is the only public write that is not signed, because a buyer's browser cannot hold a secret. It is capped: one row per request, six requests a minute per address, and no money path reads it. Everything else the buyer does goes through the provider's page.

## 2. The delivery token

| Control | Design |
|---|---|
| generation | 128 bits from `crypto.randomBytes(16)`, base64url |
| storage | SHA-256 of the token; the token itself is never stored |
| scope | one token, one sale, one file |
| expiry | 72 hours from delivery |
| downloads | five, counted on each successful stream |
| failure | one sentence naming which check failed — never "not found" for a token that merely expired |

## 3. The file

The private bucket is never public. A download streams through the app with a short-lived signed read, so the buyer's browser sees our host and an opaque path, never a storage URL. The object name is random and carries no product title or buyer reference.

## 4. Buyer data

| Stored | Not stored |
|---|---|
| the provider's buyer reference or a masked contact | card number, CVV, expiry, UPI PIN |
| the amount, the product, the time | the buyer's address or phone, unless the provider includes a masked form |
| the post that produced the click | anything from the buyer's browser beyond the referrer token |

The redacting logger strips anything matching a card-like pattern, and a CI test plants one to prove it.

## 5. The redirect

`/go/<token>` looks the token up and redirects to the **stored** target. A query parameter is ignored entirely — there is no code path that reads a URL from the request. A test asserts `?url=https://evil.example` changes nothing.

## 6. Accepted risks

| Risk | Why accepted | What changes it |
|---|---|---|
| a buyer can share their link | five downloads in 72 hours is the compromise | if a link goes public |
| the provider holds the money and the dispute process | the AI must never move money | never |
| a webhook could be delayed | the owner sees an unconfirmed checkout on the Sales screen | if delays become common |
