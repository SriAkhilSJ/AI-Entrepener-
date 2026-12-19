# Scope Definition & Prioritization — Questions

## Sources

- [desc] Initial description: "AI Founder earns its first real rupee from one Instagram business loop. The owner gives the niche; the system reads the owner's Instagram account and learns from it. If the account is new or blank, the system proposes a niche with buyer, offer and source, and the owner picks. Then it runs the loop like a founder inside the Instagram domain: research demand, competitors and gaps with real sources; choose an offer and price; create and self-evaluate real content such as captions, images, carousels and reels with motion and audio; queue it for owner approval; publish; measure reach, saves, clicks and sales; propose one evidence-based change; pivot on failure instead of stopping; keep a playbook of what was learned and record every decision with its evidence. Keep the existing fences: nothing public without owner approval, Rs 500 lifetime and Rs 10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue. Success is not a passing test or a rendered MP4. One stranger pays real money and receives the product."
- [scope] Workflow-selected scope: `feature`.

## Q1. [Business owner] What is the minimum viable scope that delivers value?

- A. The thin end-to-end loop for one owner and one Instagram business: research → offer and price → create content → owner approval queue → publish one approved post → measure → one evidence-based change → playbook
- B. A subset: research + offer + content draft + approval + publish only (measurement later)
- C. Not yet defined — recommend the minimum
- X. Other (please specify)

[Answer]: A. The thin end-to-end loop for one owner and one Instagram business: research → offer and price → create content → owner approval queue → publish one approved post → measure → one evidence-based change → playbook (2026-12-18T03:24:04Z)

## Q2. [Business owner] Which capabilities are must-have for this first version, and which can wait? (select all that apply)

- A. Must-have: research demand/competitors/gaps with real sources
- B. Must-have: offer and price choice; content creation (captions, images, carousels, reels) with self-evaluation
- C. Must-have: owner approval queue, publish to Instagram, measure reach/saves/clicks/sales, propose one evidence-based change, keep a playbook
- D. Must-have: payment (Razorpay) and delivery of the PDF/template product
- E. Nice-to-have for later: reels with audio/motion, multiple offers, deeper analytics
- X. Other (please specify)

[Answer]: A, B, C, D, E — must-haves A–D and nice-to-have-for-later E (2026-12-18T03:24:04Z)

## Q3. [Architect] What are the dependencies between capabilities?

- A. Accounts and keys first (Instagram professional account + Meta app, model API, Razorpay), then approval queue + publishing, then content creation, then measurement, then evidence-based change/playbook; payment + delivery before the first rupee
- B. Content creation can come before publishing; the approval queue is a dependency for publishing
- C. Not yet defined — map dependencies and recommend
- X. Other (please specify)

[Answer]: C. Not yet defined — map dependencies and recommend (2026-12-18T03:24:04Z)

## Q4. [Business owner] What is the sequencing preference (risk-first, value-first, dependency-first)?

- A. Risk-first: prove the live publishing and payment path with the smallest slice first (walking skeleton)
- B. Value-first: research → offer → content → approval → publish
- C. Dependency-first: follow the dependency order from Q3
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Risk-first: prove the live publishing and payment path with the smallest slice first (walking skeleton) (2026-12-18T03:24:04Z)

## Q5. [Business owner] Are there hard deadlines tied to specific capabilities?

- A. The only deadline is the 30-day verdict window measured from the first published post (payment and delivery within 30 days); no other hard deadlines
- B. A specific date — I will say it
- C. No deadlines
- D. Not yet defined
- X. Other (please specify)

[Answer]: A. The only deadline is the 30-day verdict window measured from the first published post (payment and delivery within 30 days); no other hard deadlines (2026-12-18T03:24:04Z)

## Q6. [Compliance] Which out-of-scope items should be locked in the scope document?

- A. Lock in: one owner and one Instagram business, no multi-user/multi-project, no paid ads, no DM automation, no other platforms, no paid services or recurring fees, no app-store build
- B. Same as A plus no reels with audio in version one
- C. Not yet defined — carry forward the stated boundaries
- X. Other (please specify)

[Answer]: B. Same as A plus no reels with audio in version one (2026-12-18T03:24:04Z)

## Consolidated Summary Confirmation

- Minimum viable scope (Q1): owner chose A — the thin end-to-end loop for one owner and one Instagram business: research → offer and price → create content → owner approval queue → publish one approved post → measure → one evidence-based change → playbook.
- Must-have vs nice-to-have (Q2): owner selected A–E — must-haves: research with real sources; offer and price choice plus content creation (captions, images, carousels, reels) with self-evaluation; approval queue, publish, measure, one evidence-based change, playbook; Razorpay payment and delivery. Nice-to-have for later: reels with audio/motion, multiple offers, deeper analytics.
- Dependencies (Q3): owner left to research — accounts and keys first, then approval queue and publishing, content creation, measurement, evidence-based change and playbook; payment and delivery before the first rupee; the approval queue is a hard dependency for publishing.
- Sequencing (Q4): owner chose A — risk-first walking skeleton: connect → draft → approve → publish one post → record.
- Deadlines (Q5): owner chose A — the only deadline is the 30-day verdict window measured from the first published post (payment and delivery within 30 days); no other hard deadlines.
- Out-of-scope locks (Q6): owner chose B — one owner and one Instagram business; no multi-user or multi-project; no paid ads; no DM automation; no other platforms; no paid services or recurring fees; no app-store build; no reels with audio in version one.
- Resolution note: Q2 (B/E) and Q6 (B) together mean version one covers captions, images, carousels and simple/silent reels; reels with audio/motion are deferred as nice-to-have for later.

- Looks correct
- Request changes

[Answer]: Looks correct
