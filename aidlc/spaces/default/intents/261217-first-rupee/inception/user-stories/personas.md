# Personas — 261217-first-rupee

Upstream sources: `requirements.md`, `business-overview.md`, `component-inventory.md`, `team-practices.md`, `user-stories-questions.md`.

## Evidence classification

- **Verified findings:** the owner and buyer roles come from `intent-statement.md` / `stakeholder-map.md` and `requirements.md`; screen and route mapping from `requirements.md` FR1.5; code context from `business-overview.md`.
- **Estimates:** persona descriptions are qualitative; no user interviews were run.
- **Assumptions:** the owner uses desktop for review and mobile for quick approvals; the buyer arrives from an Instagram post/reel.
- **Recommendations:** persona goals/pains are the agent's synthesis.
- **Unknowns:** exact buyer demographics beyond Hindi/Hinglish creators and aspiring founders in India.

## Persona 1 — The Owner (primary)

- **Name:** The Owner (single owner account)
- **Role:** The one human account that owns the business; final approver of every public item; decides permissions, caps, niche/offer, and next cycles.
- **Goals:** (1) earn the first real rupee from one Instagram business loop within 30 days of the first published post; (2) see the AI's reasoning and evidence before approving any public item; (3) keep control of spend and permissions without technical work.
- **Pain points:** (1) manual content and selling work; (2) distrust of low-priced Hinglish guides and AI claims; (3) non-technical — needs clear, plain-language screens and errors.
- **Context:** Hindi/Hinglish Instagram selling niche (owner-confirmed); starts with no Instagram account and must create a professional account and connect Meta app, model-provider key and Razorpay; reviews in two batch approvals a week (~3 posts/week); desktop-first review with mobile quick approvals; WCAG 2.1 AA baseline.
- **Authority:** only approver of anything public (posts, offers, checkout activation, selling); can pause/resume; no permission mode bypasses per-item approval.

## Persona 2 — The Buyer (secondary)

- **Name:** The Buyer (content creator or aspiring founder in India using Hindi/Hinglish)
- **Role:** A stranger who finds the Instagram post/reel, opens the public product page, pays via Razorpay and receives the low-priced PDF/template.
- **Goals:** get a practical, affordable Hinglish PDF guide or template that helps grow on Instagram; pay quickly via UPI/Razorpay; receive the download immediately.
- **Pain points:** free content is unstructured; courses cost ₹1,199–₹8,999; low trust in guides; wants instant, clear delivery.
- **Context:** arrives from a published Instagram post via the single permanent bio link to `/go`, enters the post's referral code, pays on the Razorpay checkout, gets an on-page download link (expiry/download limits); price band ₹99–₹149.
- **Authority:** none over the product; a payment counts as success only with payment, delivery and owner stranger/loop confirmation inside 30 days; refunds/chargebacks invalidate it.

## System actor — The AI founder

- **Role:** The AI running the loop (research, offer/price proposal, content drafting and self-evaluation, suggesting one evidence-based change, daily 09:00 IST cycle).
- **Boundary:** proposes everything with reasoning; acts only on visible proposals the owner approves; never approves, publishes unapproved content, activates checkout, resumes after stop, or exceeds ₹10/day and ₹500 lifetime caps; permission modes govern internal actions only; no automated DMs or public selling.

## Persona relationships and priority

- **Owner first** — every critical story serves the owner's approval boundary and the first-rupee evidence; the AI founder is the actor inside the owner's stories.
- **Buyer second** — the buyer's payment and delivery flow is required for the milestone's success evidence (FR6).
- **The AI founder** is not a human persona; it appears as the initiating/system actor in owner stories where proposals are generated.

## Persona-to-story mapping

| Persona | Story groups |
|---|---|
| Owner | US1, US2, US3, US4, US5, US6.4, US7, US8, US9 |
| Buyer | US6.1, US6.2, US6.3 |
| AI founder (system actor) | Acts within owner stories (proposals in US2/US3/US7, daily cycle US9) |
