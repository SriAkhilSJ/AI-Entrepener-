# Functional Design — u4-shop — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.
- [memory:M1] NEVER add paid services, paid hosting or recurring fees to version one.
- [memory:M2] NEVER let the AI post, reply, list or sell anything without an approval.

## Q1. [Money] Who takes the payment, and what does it cost?

- A. **Razorpay** — the standard Indian option: no monthly fee, roughly 2% + GST per successful payment, payouts to your bank
- B. **Gumroad** — no monthly fee, roughly 10% per sale, but it also hosts the file and the checkout page for you
- C. **Instamojo / Cashfree** — no monthly fee, similar per-transaction rate, slightly more setup
- X. Other (please specify)

[Answer]: A. Razorpay — no monthly fee, roughly 2% + GST per successful payment. (Recommended option taken while the build runs automatically; the owner may change it at the gate. Everything is built against test mode, so switching provider is one adapter file.)

## Q2. [Delivery] How does the buyer receive the file?

- A. A download page with a private link that works for 72 hours and up to 5 downloads
- B. A link that never expires
- C. Email the file to them — needs an email service, which is a new dependency and a new bill
- X. Other (please specify)

[Answer]: A. A private download page, 72 hours, at most 5 downloads. (Recommended option taken while the build runs automatically.)

## Q3. [Money] A payment succeeds but the file fails to deliver. What happens?

- A. The order shows as **PAID, NOT DELIVERED** on your Sales screen with a one-tap "deliver it now" action, and is not counted as a sale until delivered
- B. It counts as a sale and the failure is logged
- C. The provider is asked to refund automatically
- X. Other (please specify)

[Answer]: A. PAID, NOT DELIVERED with a one-tap fix, and not counted as a sale until delivered. (Recommended option taken while the build runs automatically.)

## Q4. [Price] u3 proposes a price from a fixed ladder (₹99 / ₹199 / ₹499). Should u4 keep that, or let you set the price when you approve a listing?

- A. Keep the ladder — one price per product kind, no decisions to make
- B. Let you type the price when you approve the listing, with the ladder as the suggested value
- X. Other (please specify)

[Answer]: B. The owner types the price when approving a listing; the ladder is the suggested value. (Recommended option taken while the build runs automatically — you should own the number that gets charged.)

## Assumptions & Open Questions

- The AI never charges, confirms or refunds: only the provider does. u4 reads what the provider says and records it.
- A click-out is recorded from a redirect route, attributed to the post that carried the link, and is never counted as a sale.
- The provider's webhook is the only inbound request in the whole system; it is verified by signature before anything is recorded.
- Test purchases in the build use the provider's test mode or a stub; no real money moves in any test.
