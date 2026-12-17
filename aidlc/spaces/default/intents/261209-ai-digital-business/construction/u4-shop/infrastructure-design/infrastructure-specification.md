# Infrastructure Specification — u4-shop

**This unit adds one third-party account and no host.** It runs in u1's deployable, is called by u1's clock, and its only new infrastructure facts are a private bucket, four secrets, and two public routes.

**Sources:** `../nfr-design/{performance-design,security-design,logical-components}.md`, `../functional-design/functional-spec.md`, `inception/domain-design/components.md` (ProductForge, Commerce).

## 1. What changes

| # | Resource | Change | Free? | Notes |
|---|---|---|---|---|
| 1 | Cloudflare R2 | a **private** `products` bucket (no public access, no list) | yes | separate from u2's public `posts` bucket on purpose |
| 2 | Render web service | four environment variables: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PRODUCT_BUCKET` | yes | no new instance |
| 3 | Razorpay | one account, test mode by default | no monthly fee; ~2% + GST per sale | the only paid-by-transaction thing in the system |
| 4 | Postgres | five new tables (`product`, `sale`, `delivery`, `click_out`, `refund`, `link_token`) via an additive migration | yes | inside 0.5 GB |
| 5 | Public routes | `/go/[token]`, `/buy`, `/download/[token]`, two webhooks | yes | the first public surface in the app |
| 6 | GitHub Actions | a stub-provider suite; no live key | yes | existing workflow |

## 2. What deliberately does not change

- **No checkout service, no payment SDK on the server beyond one adapter.** The buyer pays on the provider's page.
- **No email service.** The delivery is a page with a link, not a message.
- **No CDN for files.** R2 streams; a 2 MB PDF does not need one.
- **No analytics script.** Click-outs are our own route.

## 3. The public surface, precisely

| Route | Auth | Limit | What it can do |
|---|---|---|---|
| `GET /go/[token]` | the token | 6/min per address | one click-out, then a page or a redirect to a stored target |
| `GET /buy/[token]` | the token | 6/min | renders the product and price |
| `POST /api/checkout` | the token | 6/min | creates a provider order |
| `GET /download/[token]` | the token | 6/min | streams the file, counts the download |
| `POST /api/webhook/payment` | HMAC signature | 60/min | writes a sale and a delivery |
| `POST /api/webhook/refund` | HMAC signature | 60/min | writes a refund |

Every one of these is on the public internet for the first time in this project. That is why each has a limit, and why the two that write money are signed.

## 4. Environments

| Concern | Production | Local / CI |
|---|---|---|
| payments | Razorpay test mode unless `RAZORPAY_LIVE=1` | a stub provider; **no live call in any test** |
| files | the private `products` bucket | a local directory |
| webhooks | real, signed | the stub signs with a test secret |
| database | Neon/Supabase | PGlite |

## 5. Secrets

| Secret | Lives in | Rotation |
|---|---|---|
| `RAZORPAY_KEY_ID` / `_SECRET` | Render env | rotate in the provider dashboard, redeploy |
| `RAZORPAY_WEBHOOK_SECRET` | Render env | rotate in both places at once |
| `PRODUCT_BUCKET` | Render env | changes only if the bucket moves |

**A missing key does not stop the app.** It makes checkout and webhooks fail with one sentence, so the queue, the weekly read and the owner's screens keep working.

## 6. Cost

| Item | Monthly |
|---|---|
| Render, R2, Postgres, Worker, Actions | ₹0 |
| Razorpay | ₹0 fixed; ~2% + GST of each successful sale |
| **Total fixed added** | **₹0** |

A sale of ₹199 pays roughly ₹4 to the provider. That is the only cost that scales, and it only exists when money arrives.

## 7. Failure modes

| Failure | Buyer sees | Owner sees |
|---|---|---|
| provider down at checkout | one sentence and a retry | nothing until a checkout is attempted |
| webhook never arrives | the page says "waiting for confirmation" | an unconfirmed checkout line on the Sales screen |
| file missing at delivery | "this order needs attention" | PAID, NOT DELIVERED with the fix |
| bucket unreachable | the same | the same |
| a forged webhook | nothing (401) | one line in the log, never a sale |
