# Feasibility Assessment

Upstream inputs: `intent-statement.md`, `competitive-analysis.md`, `market-trends.md`, `build-vs-buy.md` (all in `aidlc/spaces/default/intents/261217-first-rupee/ideation/`).

## Verdict

**Recommendation: proceed with constraints.** The `261217-first-rupee` milestone is technically feasible with free or usage-based services inside the existing fences, but it depends on live accounts and keys the owner does not yet have, and on Meta's publishing API rules and India's data-protection timeline. No blocker makes the milestone impossible; the live path starts only after the accounts exist.

## Evidence classification

- **Verified findings** (from the upstream artifacts and the repo):
  - The existing `ai-founder` repository is a Next.js 15 + React 19 + TypeScript app using Drizzle ORM over Postgres/PGlite, with Vitest and Playwright tests, ESLint, and Node >=22 (`package.json`). Source: repository inspection.
  - Instagram publishing through the API requires an Instagram professional account; the Instagram Login route works without a Facebook Page and uses `instagram_business_basic` and `instagram_business_content_publish`. Source: Meta for Developers, *Content Publishing*, cited in `market-trends.md`.
  - Media must be at a public URL; image posts are JPEG; an unpublished container expires in 24 hours; Meta's docs give conflicting daily limits (100 vs 50 per rolling 24 hours) and expose `content_publishing_limit` to read the live value. Sources: Meta docs, Preflight.social, LotSocial, cited in `market-trends.md`.
  - Razorpay lists 2% + 18% GST per successful domestic transaction, no setup or annual fee. Source: Razorpay pricing, cited in `market-trends.md`.
  - India DPDP Rules 2025: main obligations (notice, security safeguards, breach intimation, retention, rights) apply from 13 May 2027. Sources: PIB/MeitY, cited in `market-trends.md`.
  - Global SaaS alternatives are USD recurring subscriptions (Predis.ai $19/month billed yearly for Core without auto-posting; Hootsuite $69/user/month billed yearly). Source: vendor pricing pages cited in `competitive-analysis.md` and `build-vs-buy.md`.
  - The owner confirmed: no Instagram/Meta, model-provider or payment accounts or keys exist yet; budget ₹100–500 one-time, ₹500 lifetime and ₹10/day model caps; 30-day verdict window; two batch approvals a week; no paid ads, no paid services, no fabricated numbers or revenue; one owner and one Instagram business. Source: `intent-statement.md` and Q1–Q7 answers in `feasibility-questions.md`.
- **Estimates:** none. No effort hours, cost projections, or conversion rates were computed.
- **Assumptions (not verified):**
  - That the owner can create an Instagram professional account and a Meta app, and complete any required app setup, before go-live.
  - That the model API can produce the needed captions, images, carousels and reels within the ₹500 lifetime and ₹10/day caps.
  - That free-tier hosting (Vercel preferred, Render acceptable) supports the loop's background/scheduled work.
  - That buyers will pay via Razorpay payment links/checkout, and that the 2% + GST fee is acceptable within the ₹99–₹149 price band observed in `competitive-analysis.md`.
- **Unknowns:**
  - Exact Meta app-review or Business-verification steps at build time (Standard access may suffice for the owner's own account; Advanced access is required for other people's accounts).
  - The live publishing limit for the owner's account (100 vs 50 per 24 hours; read via `content_publishing_limit`).
  - Model cost per generated post and the practical image/video quality achievable inside the caps.
  - Exact DPDP compliance obligations for a one-owner tool before and after 13 May 2027.
  - Razorpay onboarding/KYC time for the owner.

## Technical viability

- **Feasible now:** the loop's pieces — research, offer/pricing, content generation, owner approval queue, publishing orchestration, measurement, one evidence-based change, playbook and permissions — can be built inside the existing Next.js/TypeScript/Drizzle repository with free or usage-based services.
- **Hard external dependencies:** Instagram professional account + Meta app (Instagram Login, publishing permission), a model-provider API key, Razorpay merchant account. None exist yet (owner answer Q7 / `intent-statement.md` live-path readiness).
- **Platform constraints to design around:** professional account only; public media URL; JPEG images; 24-hour container expiry; daily publishing limit read live; page publishing authorization; `is_ai_generated` disclosure flag where applicable (all cited in `market-trends.md`).
- **Cost viability:** free hosting and free-tier/local database; Razorpay only charges per successful transaction (2% + GST); model API usage must be metered and capped at ₹10/day and ₹500 lifetime. Avoids the USD recurring SaaS plans listed in `build-vs-buy.md`.
- **Data-protection viability:** one owner's account and one buyer's payment/delivery records is a small data footprint; keep collection minimal, store consent/purpose, secure access, plan for May 2027 obligations.
- **Organizational viability:** two people, AI-assisted building; owner available for two batch approvals a week; no change freeze or competing priority reported.

## Risk analysis (summary; detail in `raid-log.md`)

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Live accounts/keys not ready in time | High | High | Owner obtains Instagram/Meta, model-provider and payment accounts and keys before go-live; build against stub seams first |
| Meta publishing limitations or review friction | Medium | High | Use Instagram Login route for the owner's own professional account; check `content_publishing_limit`; handle PPA; keep human approval before every publish |
| Model spend exceeds caps | Medium | Medium | Enforce ₹10/day and ₹500 lifetime caps in code; record every call's cost; stop gracefully when capped |
| DPDP obligations | Low now / Medium from May 2027 | Medium | Minimal data, notice, access control, retention/erasure plan; review before 13 May 2027 |
| Payment onboarding delay or fee erosion | Medium | Medium | Start Razorpay onboarding early; price in the observed ₹99–₹149 band; show real fee in playbook |
| Low buyer trust / no sale in 30 days | Medium | High | Evidence-based playbook and proof; pivot rule after 30 days as specified in intent; one change at a time |
| Scope creep beyond one owner/one account | Low | Medium | Keep the stated product boundaries; reject multi-user and other platforms |

## Recommendation

Proceed to Scope Definition with these constraints recorded in `constraint-register.md` and monitored in `raid-log.md`. The first milestone remains the first real rupee from one Instagram business loop on one owner account, within the ₹500 lifetime / ₹10/day caps and no-public-without-approval rule.
