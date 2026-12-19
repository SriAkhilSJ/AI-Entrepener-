# Requirements Analysis — Questions

## Sources

- [desc] Initial description: "AI Founder earns its first real rupee from one Instagram business loop. The owner gives the niche; the system reads the owner's Instagram account and learns from it. If the account is new or blank, the system proposes a niche with buyer, offer and source, and the owner picks. Then it runs the loop like a founder inside the Instagram domain: research demand, competitors and gaps with real sources; choose an offer and price; create and self-evaluate real content such as captions, images, carousels and reels with motion and audio; queue it for owner approval; publish; measure reach, saves, clicks and sales; propose one evidence-based change; pivot on failure instead of stopping; keep a playbook of what was learned and record every decision with its evidence. Keep the existing fences: nothing public without owner approval, Rs 500 lifetime and Rs 10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue. Success is not a passing test or a rendered MP4. One stranger pays real money and receives the product."
- [scope] Workflow-selected scope: `feature`.

## Q1. [Product owner] Should the first-rupee work build on the newer project-scoped u1–u9 stack or the legacy single-owner screens?

The existing repo has two generations: the retired single-owner app and the newer project-scoped u1–u9 stack (console, ledger, review desk, Instagram, commerce, learning).

- A. Build on the newer project-scoped u1–u9 stack (recommended by the code knowledge base); reuse existing pieces rather than duplicate
- B. Extend the legacy single-owner screens
- C. Both — keep them working and add the loop where it fits
- D. Not yet defined — inspect and recommend
- X. Other (please specify)

[Answer]: A. Build on the newer project-scoped u1–u9 stack (recommended by the code knowledge base); reuse existing pieces rather than duplicate (2026-12-18T05:25:29Z)

## Q2. [Product owner] Which existing capabilities should be reused rather than rebuilt?

- A. Reuse research/strategy (u3), content/review desk/approval gate (u4), Instagram publishing/insights (u5), commerce/checkout/delivery (u6), learning/playbook/experiments (u7), ledger caps (u2), console (u8); build only the gaps for the Hinglish low-priced PDF/template offer and the first-rupee loop
- B. Rebuild the loop fresh
- C. Not yet defined — inspect and recommend
- X. Other (please specify)

[Answer]: A. Reuse research/strategy (u3), content/review desk/approval gate (u4), Instagram publishing/insights (u5), commerce/checkout/delivery (u6), learning/playbook/experiments (u7), ledger caps (u2), console (u8); build only the gaps for the Hinglish low-priced PDF/template offer and the first-rupee loop (2026-12-18T05:25:29Z)

## Q3. [Product owner] What should the buyer's offer and delivery look like for the first version?

- A. Low-priced PDF/template (₹99–₹149 band) sold by Razorpay checkout, on-page instant download link with expiry/download limit (existing delivery grants), delivery confirmation recorded on download
- B. Same but email delivery
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Low-priced PDF/template (₹99–₹149 band) sold by Razorpay checkout, on-page instant download link with expiry/download limit (existing delivery grants), delivery confirmation recorded on download (2026-12-18T05:25:29Z)

## Q4. [Business owner] What performance and reliability targets matter for this one-owner product?

- A. Owner approval is never bypassed; publish and payment webhook handled reliably (idempotent, reconciliation for uncertain outcomes); app usable within ~3 seconds on free hosting; daily tick scheduler; no uptime SLA beyond free tier
- B. Best-effort only
- C. Not yet defined — recommend minimal measurable targets
- X. Other (please specify)

[Answer]: A. Owner approval is never bypassed; publish and payment webhook handled reliably (idempotent, reconciliation for uncertain outcomes); app usable within ~3 seconds on free hosting; daily tick scheduler; no uptime SLA beyond free tier (2026-12-18T05:25:29Z)

## Q5. [Security/Compliance] Which non-functional requirements should be explicit?

- A. Owner session + same-origin checks on all writes; secrets encrypted; no secret logging; minimal personal data (owner account, buyer payment/delivery records), DPDP-aware; no live external calls in tests; audit trail on decisions
- B. Same plus a formal security review before go-live
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: B. Same plus a formal security review before go-live — include a documented internal security review before go-live; no paid external audit or service (2026-12-18T05:25:29Z)

## Q6. [Product owner] What scope boundary should the requirements honour for this first milestone?

- A. Only the confirmed milestone: one owner, one Instagram business, research → offer → content → approve → publish → measure → evidence-based change → playbook; payment and delivery; no paid ads, no DM automation, no other platforms, no audio/motion reels, no USD recurring SaaS
- B. Include nice-to-haves (audio/motion reels, multiple offers, deeper analytics)
- C. Not yet defined — follow scope-document
- X. Other (please specify)

[Answer]: A. Only the confirmed milestone: one owner, one Instagram business, research → offer → content → approve → publish → measure → evidence-based change → playbook; payment and delivery; no paid ads, no DM automation, no other platforms, no audio/motion reels, no USD recurring SaaS (2026-12-18T05:25:29Z)

## Q7. [Architect] Should the issues found in the code scan be fixed in this milestone?

The scan flagged a likely middleware gap (`PUBLIC_API` not covering `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`) and migration metadata drift.

- A. Fix the ones that block publish/tick/webhooks as part of this milestone; track the rest as tech debt
- B. Fix all of them in this milestone
- C. Do not fix any in this milestone
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Fix the ones that block publish/tick/webhooks as part of this milestone; track the rest as tech debt (2026-12-18T05:25:29Z)

## Consolidated Summary Confirmation

- Stack and reuse (Q1): owner chose A — build on the newer project-scoped u1–u9 stack; reuse existing pieces rather than duplicate.
- Capability reuse (Q2): owner chose A — reuse research/strategy (u3), content/review desk/approval gate (u4), Instagram publishing/insights (u5), commerce/checkout/delivery (u6), learning/playbook/experiments (u7), ledger caps (u2), console (u8); build only the gaps for the Hinglish low-priced PDF/template offer and the first-rupee loop.
- Buyer offer and delivery (Q3): owner chose A — low-priced PDF/template (₹99–₹149 band) sold by Razorpay checkout, on-page instant download link with expiry/download limit (existing delivery grants), delivery confirmation recorded on download.
- Performance and reliability (Q4): owner chose A — owner approval never bypassed; publish and payment webhook handled reliably (idempotent, reconciliation for uncertain outcomes); app usable within ~3 seconds on free hosting; daily tick scheduler; no uptime SLA beyond free tier.
- Security and compliance (Q5): owner chose B — all of: owner session + same-origin checks on all writes; secrets encrypted; no secret logging; minimal personal data (owner account, buyer payment/delivery records), DPDP-aware; no live external calls in tests; audit trail on decisions; PLUS a documented internal security review before go-live (no paid external audit or service).
- Scope boundary (Q6): owner chose A — only the confirmed milestone: one owner, one Instagram business, research → offer → content → approve → publish → measure → evidence-based change → playbook; payment and delivery; no paid ads, no DM automation, no other platforms, no audio/motion reels, no USD recurring SaaS.
- Scan issues (Q7): owner chose A — fix the ones that block publish/tick/webhooks in this milestone; track the rest as tech debt.

- Looks correct
- Request changes

[Answer]: Looks correct
