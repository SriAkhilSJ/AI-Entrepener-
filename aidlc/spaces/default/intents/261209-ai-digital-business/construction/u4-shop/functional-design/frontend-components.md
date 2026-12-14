# Frontend Components — u4-shop

Two surfaces: the **buyer's** pages, which are public and outside the app's login, and the **Sales** screen, which is the owner's.

## Buyer surfaces (public, no session)

```
BuyPage (/buy/[token])                 server-rendered, records the click-out
├── ProductCard                        title, what you receive, price
├── PayButton                          asks the provider to collect
└── TrustLine                          "Delivered instantly. 72-hour download link."

DeliveryPage (/download/[token])       server-rendered after confirmation
├── DeliveredCard                      product title, order reference
├── DownloadButton                     streams the file
└── HelpLine                           what to do if the link fails
```

| Component | Props | Notes |
|---|---|---|
| `ProductCard` | `title`, `format`, `pricePaise`, `whatYouGet` | no buyer data, no login |
| `PayButton` | `productId`, `pricePaise` | posts to `/api/checkout`; disabled while pending |
| `DeliveredCard` | `orderRef`, `title` | never shows the buyer's contact back to them |
| `DownloadButton` | `token` | one request, then the count is spent |

**Accessibility:** both pages are scanned at WCAG 2.1 AA; the pay action is a real button, the price is text, and every failure is a sentence rather than a colour.

**No tracking pixels, no third-party scripts.** The only outbound request is the provider's own checkout.

## Owner surface (behind the login)

```
SalesPage (/sales)                     server-rendered from u1's folded facts
├── NeedsAttentionList                 PAID, NOT DELIVERED, each with "deliver it now"
├── SalesTable                         product, amount, buyer reference, delivered at
└── ClickOutTable                      link, post, platform, count — never mixed with sales
```

| Component | Props | Local state |
|---|---|---|
| `NeedsAttentionList` | `orders[]` | per-row `delivering` |
| `SalesTable` | `sales[]` | none |
| `ClickOutTable` | `clickOuts[]` | none |

**The number on this screen is the same number the dashboard shows**, because both read u1's fold (BR4.1). No screen computes its own total.

## Interaction flows

**Deliver it now.** One tap → `POST /api/deliver` with the sale id → the delivery is created and the link shown → the row moves from `paid_not_delivered` to `delivered` and joins the sales table.

**A refund appears.** The sale leaves the sales table and its amount leaves the week's total on the next render — no action needed, and no button to press.

**A click-out.** Shown separately, with its post and platform, and never summed into revenue. The column heading says "clicks, not sales".

## Form validation

| Field | Rule | Message |
|---|---|---|
| price (on the approval card, shared with u3's card) | whole rupees, ₹1–₹100,000 | "A price between ₹1 and ₹1,00,000." |
| checkout | none the buyer types | — |

## API integration points

| Call | Route | Who |
|---|---|---|
| `POST /api/checkout` | creates a provider order | the buyer page |
| `POST /api/webhook/payment` | verified payment | the provider only |
| `POST /api/webhook/refund` | verified refund | the provider only |
| `GET /download/[token]` | serves the file | the buyer, with a valid token |
| `POST /api/deliver` | the owner's "deliver it now" | owner session |
