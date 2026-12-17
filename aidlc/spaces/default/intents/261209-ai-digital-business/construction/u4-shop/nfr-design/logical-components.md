# Logical Components — u4-shop

```
src/foundation/shop/
├── registration.ts        registers `manufacture` with u1's clock
├── manufacture.ts         build the file, check it, store it, record the product (C6d)
├── pdf.ts                 the code-built document renderer
├── store.ts               products, sales, deliveries, click-outs, refunds, link tokens
├── links.ts               /go/<token> resolution and the click-out record
├── checkout.ts            create a provider order, from the buyer page
├── delivery.ts            create a delivery, count downloads, stream the file
└── provider/
    ├── razorpay.ts        the one adapter: orders, webhook verification
    └── signature.ts       HMAC over the raw body, constant time
```

| Part | Responsibility | Never |
|---|---|---|
| `registration` | one handler, `manufacture` | reads or writes money |
| `manufacture` | one listing → one file | calls a model for the product's text |
| `pdf` | deterministic layout from the listing's body | invents content |
| `links` | token → target, and one click-out | redirects to a URL from the request |
| `checkout` | ask the provider for an order | marks anything paid |
| `delivery` | sale → delivery → stream | serves a file without a valid token |
| `provider/razorpay` | the only outbound money call | issues a refund |

## How it plugs into u1, u2 and u3

| Direction | Contract | Call |
|---|---|---|
| u1 → u4 | C17 | `registerJob('manufacture', …)` |
| u4 → u1 | C6d | `recordProduct` (the buy link and file ref the publish path reads) |
| u4 → u1 | C6b | `hold` when a product is refused or a file is missing |
| u4 → u1 | C7 | `publishSaleFact` with `sale` / `delivery` / `refund` |
| u4 → u1 | C16 | the per-post visit fact |
| u3 → u4 | BR4.4 | the `LinkToken` recorded at draft time, which the caption carries |

## Deliberate omissions

Drafting (u3), publishing (u2), the dashboard (u5). The buyer pages are public by design and hold no session; everything else is behind the owner's login.

The boundary test: no file in `shop/` may import the model client, the Instagram client, or a queue transition.
