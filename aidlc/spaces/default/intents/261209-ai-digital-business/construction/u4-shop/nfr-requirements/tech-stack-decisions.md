# Tech Stack Decisions — u4-shop

| # | Decision | Choice | Free? | Why, and what was rejected |
|---|---|---|---|---|
| 1 | Payment provider | **Razorpay**, behind a `PaymentProvider` interface | no monthly fee; ~2% + GST per sale | the Indian standard, payouts to a bank, hosted checkout. Rejected: Gumroad (10% and it owns the customer), Stripe (India onboarding is painful) |
| 2 | Checkout | **the provider's hosted page**, opened from our buy page | yes | no card data ever touches our server (S43). Rejected: an embedded card form (PCI scope we cannot carry) |
| 3 | Webhook | **one signed endpoint per event kind**, verified with the provider's secret | yes | the only inbound write in the system. Rejected: polling the provider (rate limits, and it hides failures) |
| 4 | Product files | **the private R2 bucket** (u2's sibling), streamed through a signed read | yes | the file must never be public; a shared link is the delivery token, not the object URL |
| 5 | PDF generation | **code-built PDF from the listing's body** (a small template renderer) | yes | deterministic, no per-document cost. Rejected: a document SaaS (a bill), a model writing the PDF (unpredictable layout) |
| 6 | Delivery links | **128-bit token, hashed at rest**, 72 h, 5 downloads | yes | no service needed; the database is the only store |
| 7 | Click-out redirect | **our own route**, target stored at draft time | yes | no link-shortener service, no open redirect |
| 8 | Money maths | **integer paise**, folded in u1 | yes | no floats, and one fold for every screen |

## Secrets

| Variable | What | Who sets it | When |
|---|---|---|---|
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | the provider's API keys | the owner, at deployment | when the account exists |
| `RAZORPAY_WEBHOOK_SECRET` | the signature secret | the owner, in the provider dashboard | the same moment |
| `PRODUCT_BUCKET` | the private bucket name | the owner | deployment |

**Test mode is the default.** A build without `RAZORPAY_LIVE=1` refuses to create a live order and says so — the same guard u2 uses for Instagram.

## What this unit deliberately does not decide

The niche (u3), the posts (u2), the dashboard (u5). And it does not implement refunds: it records the ones the provider reports, and has no function that issues one.
