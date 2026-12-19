# Feasibility & Constraints — Questions

## Sources

- [desc] Initial description: "AI Founder earns its first real rupee from one Instagram business loop. The owner gives the niche; the system reads the owner's Instagram account and learns from it. If the account is new or blank, the system proposes a niche with buyer, offer and source, and the owner picks. Then it runs the loop like a founder inside the Instagram domain: research demand, competitors and gaps with real sources; choose an offer and price; create and self-evaluate real content such as captions, images, carousels and reels with motion and audio; queue it for owner approval; publish; measure reach, saves, clicks and sales; propose one evidence-based change; pivot on failure instead of stopping; keep a playbook of what was learned and record every decision with its evidence. Keep the existing fences: nothing public without owner approval, Rs 500 lifetime and Rs 10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue. Success is not a passing test or a rendered MP4. One stranger pays real money and receives the product."
- [scope] Workflow-selected scope: `feature`.

## Q1. [Architect] What existing systems, accounts, or repositories must this integrate with?

- A. Only the existing `ai-founder` repo (Next.js 15 + TypeScript + Drizzle/Postgres) plus the owner's Instagram professional account (Instagram Login / Meta Graph API), a model-provider API, a payment provider (Razorpay), and free hosting (Vercel preferred) — no other systems
- B. Also another system — I will name it
- C. Not yet defined — inspect the repo and recommend
- X. Other (please specify)

[Answer]: A. Only the existing ai-founder repo (Next.js 15 + TypeScript + Drizzle/Postgres) plus the owner's Instagram professional account (Instagram Login / Meta Graph API), a model-provider API, a payment provider (Razorpay), and free hosting (Vercel preferred) — no other systems (2026-12-18T03:19:28Z)

## Q2. [Compliance] Which regulatory and compliance requirements apply to version one?

- A. India DPDP Act 2023 + DPDP Rules 2025 (phased; main obligations from 13 May 2027), Meta platform policy (Instagram professional account + Graph API publishing), no stored card data (gateway handles payments), minimal data
- B. DPDP only; Meta policy handled by the owner
- C. Not yet defined — recommend the minimum for a one-owner, India-only tool
- X. Other (please specify)

[Answer]: A. India DPDP Act 2023 + DPDP Rules 2025 (phased; main obligations from 13 May 2027), Meta platform policy (Instagram professional account + Graph API publishing), no stored card data (gateway handles payments), minimal data (2026-12-18T03:19:28Z)

## Q3. [Architect] What is the team's current tech stack and skill profile?

- A. The existing repo is Next.js 15 + React 19 + TypeScript + Drizzle ORM + Postgres/PGlite, with Vitest/Playwright tests; two people build with AI assistance; free-tier hosting preferred
- B. Same repo, but no one is deeply familiar with the stack — keep it simple and well-documented
- C. Not yet defined — inspect the repo and recommend
- X. Other (please specify)

[Answer]: C. Not yet defined — inspect the repo and recommend (2026-12-18T03:19:28Z)

## Q4. [Business owner] What are the budget and timeline constraints for this milestone?

- A. ₹100–500 one-time tooling budget, ₹500 lifetime and ₹10/day model caps, 30-day verdict window from the first published post; target one stranger pays within that window
- B. Budget same, but the timeline is flexible — no deadline
- C. Not yet defined — recommend the minimum
- X. Other (please specify)

[Answer]: A. ₹100–500 one-time tooling budget, ₹500 lifetime and ₹10/day model caps, 30-day verdict window from the first published post; target one stranger pays within that window (2026-12-18T03:19:28Z)

## Q5. [Business owner] Are there organizational blockers (change freeze, competing priorities, availability)?

- A. No change freeze; the owner is available for two batch approvals a week (~3 posts a week); no competing priorities blocking this
- B. Some availability limits — I will describe them
- C. Not yet defined
- X. Other (please specify)

[Answer]: A. No change freeze; the owner is available for two batch approvals a week (~3 posts a week); no competing priorities blocking this (2026-12-18T03:19:28Z)

## Q6. [Architect] What cloud accounts or services are in use or allowed for version one?

- A. Free hosting (Vercel preferred, Render free acceptable), free-tier database or local PGlite, Meta Graph API (free), Razorpay (per-transaction), model API within caps — no paid cloud services, no AWS accounts
- B. Vercel + Supabase free tier if available; otherwise local-only
- C. Not yet defined — recommend the minimum free setup
- X. Other (please specify)

[Answer]: A. Free hosting (Vercel preferred, Render free acceptable), free-tier database or local PGlite, Meta Graph API (free), Razorpay (per-transaction), model API within caps — no paid cloud services, no AWS accounts (2026-12-18T03:19:28Z)

## Q7. [Compliance] What is the biggest technical risk to surface early?

- A. Live accounts and keys for Instagram/Meta, model provider, and payment do not exist yet (owner confirmed none); Meta app review/API limits; DPDP compliance later
- B. Payment gateway onboarding/verification in India could take time
- C. Not yet defined — research the risks and rank them
- X. Other (please specify)

[Answer]: A. Live accounts and keys for Instagram/Meta, model provider, and payment do not exist yet (owner confirmed none); Meta app review/API limits; DPDP compliance later (2026-12-18T03:19:28Z)

## Consolidated Summary Confirmation

- Integrations (Q1): owner chose A — the existing ai-founder repo plus the owner's Instagram professional account (Instagram Login / Meta Graph API), a model-provider API, a payment provider (Razorpay), and free hosting (Vercel preferred); no other systems.
- Compliance (Q2): owner chose A — India DPDP Act 2023 + DPDP Rules 2025 (main obligations from 13 May 2027), Meta platform policy (professional account + Graph API publishing), no stored card data (gateway handles payments), minimal data.
- Tech stack and skills (Q3): owner left to research — repo inspection shows Next.js 15 + React 19 + TypeScript + Drizzle ORM + Postgres/PGlite, Vitest/Playwright, ESLint, Node >=22; two people build with AI assistance.
- Budget and timeline (Q4): owner chose A — ₹100–500 one-time tooling budget, ₹500 lifetime and ₹10/day model caps, 30-day verdict window from the first published post.
- Blockers (Q5): owner chose A — no change freeze; owner available for two batch approvals a week (~3 posts a week); no competing priorities.
- Cloud services allowed (Q6): owner chose A — free hosting (Vercel preferred, Render free acceptable), free-tier database or local PGlite, Meta Graph API (free), Razorpay (per-transaction), model API within caps; no paid cloud services, no AWS accounts.
- Biggest early risk (Q7): owner chose A — live accounts and keys for Instagram/Meta, model provider and payment do not exist yet; Meta app review/API limits; DPDP compliance later.

- Looks correct
- Request changes

[Answer]: Looks correct
