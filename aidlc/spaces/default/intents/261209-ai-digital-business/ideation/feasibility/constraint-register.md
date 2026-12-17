# Constraint Register

Every constraint below comes from a recorded answer, from `intent-capture/intent-statement.md`, or from a decision the owner made at this stage's gate. Nothing here is inferred.

## Technical Constraints

| ID | Constraint | Impact | Source |
|---|---|---|---|
| TC-1 | No existing system to integrate with; a personal Instagram account is created for this | Removes integration risk; nothing to migrate or connect | Feasibility Q1 |
| TC-2 | Products are digital files (templates, guides, pitch decks), format chosen per niche | No printing, no stock, no shipping; delivery is a download | Intent Q14; feasibility gate |
| TC-3 | Selling runs through the owner's own website reached from a button in an Instagram DM | A website and a payment platform must be set up — the first real build work in this project | Feasibility gate |
| TC-4 | Instagram is the only acquisition channel; the website is only where money changes hands | One platform's reach determines all traffic; a storefront alone brings no visitors | Intent Q8 |
| TC-5 | Posting must be organic; no paid reach is available | Growth depends entirely on content, and starts from a zero-follower account | Intent Q8, Q12; Feasibility Q4 |
| TC-6 | A comment must trigger an automatic DM carrying the button | Requires a DM automation tool or platform feature; this is a hard dependency, not an optional nicety | Feasibility gate |

## Budget and Time Constraints

| ID | Constraint | Impact | Source |
|---|---|---|---|
| BC-1 | ₹100–500 total, spent once, for testing | No advertising; payment-platform fees and any automation tool must fit inside it | Feasibility Q4 |
| BC-2 | No deadline is set | The loop can be built carefully, but there is no forcing function on the schedule | Feasibility Q4 |
| BC-3 | Price point is ₹49–₹99 per product | Revenue per sale is small; payment-platform fees eat a visible share of each sale | Intent Q10 |

## Organisational Constraints

| ID | Constraint | Impact | Source |
|---|---|---|---|
| OC-1 | One person, no team, no partner | Every human step is the owner's; the system must minimise them | Intent Q5 |
| OC-2 | The owner is non-technical and builds by prompting | Website and payment setup must be done for them, not described to them | Feasibility Q3 |
| OC-3 | Approval is per listing, not per sale | The owner approves each product before it goes live; after that it sells unattended | Feasibility gate |
| OC-4 | The owner does not yet know what to post or how to sell | The system must supply marketing judgement rather than request it | Feasibility Q5 |
| OC-5 | Refunds and re-sends are system-handled | Consistent with a payment platform that can refund and re-send without a manual transfer | Intent Q13; feasibility gate |

## Regulatory and Commercial Constraints

| ID | Constraint | Impact | Source |
|---|---|---|---|
| RC-1 | No legal or tax requirement is in scope for the first version | Starting informal; no invoicing, registration or tax handling is built | Feasibility Q2 |
| RC-2 | Buyers are in India and content is in Hindi or Hinglish | Language and price are fixed for this version; no localisation work | Intent Q11 |
| RC-3 | The audience is content creators and aspiring founders, which is the most contested segment on Instagram | Differentiation must come from selling assets, not advice, or the product is indistinguishable from free content | Feasibility gate |

## Constraint Priority

1. **TC-3, TC-6** — the website and the comment-to-DM automation are the first things that must exist.
2. **OC-3** — defines the approval boundary: listing, not sale.
3. **TC-4, TC-5, BC-1** — together they define growth: content only, no spend.
4. **RC-3** — shapes what the product must be to survive in a crowded audience.
