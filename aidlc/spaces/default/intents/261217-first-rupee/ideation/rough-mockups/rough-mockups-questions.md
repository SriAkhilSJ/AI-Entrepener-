# Rough Mockups & Concept Visualization — Questions

## Sources

- [desc] Initial description: "AI Founder earns its first real rupee from one Instagram business loop. The owner gives the niche; the system reads the owner's Instagram account and learns from it. If the account is new or blank, the system proposes a niche with buyer, offer and source, and the owner picks. Then it runs the loop like a founder inside the Instagram domain: research demand, competitors and gaps with real sources; choose an offer and price; create and self-evaluate real content such as captions, images, carousels and reels with motion and audio; queue it for owner approval; publish; measure reach, saves, clicks and sales; propose one evidence-based change; pivot on failure instead of stopping; keep a playbook of what was learned and record every decision with its evidence. Keep the existing fences: nothing public without owner approval, Rs 500 lifetime and Rs 10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue. Success is not a passing test or a rendered MP4. One stranger pays real money and receives the product."
- [scope] Workflow-selected scope: `feature`.

## Q1. [Design] What are the primary user entry points and key screens/views?

- A. Web app for the one owner: Dashboard (loop status), Research & offer, Content queue (approve/reject proposals), Published & metrics, Playbook; owner sign-in
- B. Same as A, plus a public product page for buyers (offer + Razorpay pay button + delivery)
- C. Same as B with no dashboard analytics beyond simple metrics
- D. Not yet defined — recommend the minimum
- X. Other (please specify)

[Answer]: B. Same as A, plus a public product page for buyers (offer + Razorpay pay button + delivery) (2026-12-18T03:33:56Z)

## Q2. [Design] What is the core user flow (happy path)?

- A. Owner signs in → sees proposed niche/offer → reviews content queue → approves an item → system publishes after approval → owner sees measured reach/saves/clicks/sales → reviews one suggested change → playbook updated
- B. Owner approves queue items only; research, offer and metrics are read-only views
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Owner signs in → sees proposed niche/offer → reviews content queue → approves an item → system publishes after approval → owner sees measured reach/saves/clicks/sales → reviews one suggested change → playbook updated (2026-12-18T03:33:56Z)

## Q3. [Design] What does the information hierarchy look like?

- A. Top-level: Queue (primary action: approve), Dashboard (status of the loop), Research & Offer, Metrics, Playbook, Settings (permissions and caps)
- B. Queue first, then Playbook, then Settings; others secondary
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Top-level: Queue (primary action: approve), Dashboard (status of the loop), Research & Offer, Metrics, Playbook, Settings (permissions and caps) (2026-12-18T03:33:56Z)

## Q4. [Design] Are there existing brand guidelines, design systems, or UI patterns to follow?

- A. No existing brand system; use simple, clean defaults from the existing Next.js app's styles, one primary action per screen, clear language for a non-technical owner
- B. Follow the repo's existing component styles and conventions
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: B. Follow the repo's existing component styles and conventions (2026-12-18T03:33:56Z)

## Q5. [Design] What device/form factors must be supported?

- A. Responsive web; desktop first for the owner's review work, mobile usable for quick approvals
- B. Desktop only for version one
- C. Mobile only
- D. Not yet defined — recommend responsive web
- X. Other (please specify)

[Answer]: A. Responsive web; desktop first for the owner's review work, mobile usable for quick approvals (2026-12-18T03:33:56Z)

## Q6. [Design] Are there known accessibility requirements?

- A. WCAG 2.1 AA baseline: keyboard operable, visible focus, labels, 4.5:1 contrast, 44x44 touch targets, status not by colour alone, simple plain-language errors
- B. Same as A but no formal audit in version one
- C. Not yet defined — apply WCAG 2.1 AA baseline
- X. Other (please specify)

[Answer]: B. Same as A but no formal audit in version one (2026-12-18T03:33:56Z)

## Consolidated Summary Confirmation

- Entry points and screens (Q1): owner chose B — owner web app (Dashboard, Research & offer, Content queue, Published & metrics, Playbook, owner sign-in) plus a public product page for buyers (offer + Razorpay pay button + delivery).
- Core user flow (Q2): owner chose A — owner signs in → proposed niche/offer → content queue → approves an item → system publishes after approval → owner sees measured reach/saves/clicks/sales → reviews one suggested change → playbook updated.
- Information hierarchy (Q3): owner chose A — top-level: Queue (primary action: approve), Dashboard (loop status), Research & Offer, Metrics, Playbook, Settings (permissions and caps).
- Design system (Q4): owner chose B — follow the repo's existing component styles and conventions.
- Device/form factors (Q5): owner chose A — responsive web; desktop first for the owner's review work, mobile usable for quick approvals.
- Accessibility (Q6): owner chose B — WCAG 2.1 AA baseline (keyboard operable, visible focus, labels, 4.5:1 contrast, 44x44 touch targets, status not by colour alone, plain-language errors), no formal audit in version one.

- Looks correct
- Request changes

[Answer]: Looks correct
