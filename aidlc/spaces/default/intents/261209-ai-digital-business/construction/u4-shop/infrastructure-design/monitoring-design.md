# Monitoring Design — u4-shop

The owner's three questions about money: **did it sell, did the buyer get the file, and is anything stuck?**

## 1. Signals

| ID | Signal | Source | Threshold | Owner sees |
|---|---|---|---|---|
| M1 | a sale was recorded | `Sale` row | every sale | one activity line with the product and amount |
| M2 | a delivery failed | `Sale.state = paid_not_delivered` | any | the attention list at the top of Sales, plus a banner |
| M3 | an unconfirmed checkout | a provider order with no sale after 30 minutes | any | one line on Sales: "a checkout started and never confirmed" |
| M4 | forged or failed webhooks | rejection log | 3 in an hour | one line: "something is sending payment messages that fail the signature check" |
| M5 | a refund | `Refund` row | every refund | one activity line; the sale leaves the total |
| M6 | downloads exhausted or expired | delivery counters | a buyer asking twice | nothing proactive; the download page explains it |
| M7 | the provider key is rejected | 401 from the provider | any | one banner: "the payment provider refused our key" |

## 2. Activity lines

| Trigger | Line |
|---|---|
| sale | "Sold '<title>' for ₹199. The file is on its way." |
| delivered | "'<title>' delivered. This week: ₹X." |
| paid, not delivered | "₹199 arrived for '<title>' but the file didn't go. Fix it on the Sales screen." |
| refund | "₹199 refunded for '<title>'. It's out of this week's sales." |
| click-out | nothing per click; the Sales screen counts them |

## 3. What is logged, never shown

Order ids, amounts, product ids, reason codes. Never the buyer's contact, never a token, never a card-shaped string.

## 4. What does not exist

- No email or SMS to the buyer — the delivery is a page.
- No provider dashboard link in the app; the owner can open it themselves.
- No revenue chart here; that is u5's dashboard reading the same fold.
