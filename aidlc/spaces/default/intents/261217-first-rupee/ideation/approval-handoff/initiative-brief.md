# Initiative Brief — 261217-first-rupee

Upstream sources: `intent-statement.md`, `stakeholder-map.md`, `scope-document.md`, `intent-backlog.md`, `competitive-analysis.md`, `feasibility-assessment.md`, `constraint-register.md`, `team-assessment.md`, `wireframes.md`.

## Evidence classification

- **Verified findings:** owner-confirmed scope, fences, success evidence and answers; sourced market/regulatory facts from `competitive-analysis.md` and `constraint-register.md`.
- **Estimates:** none numeric; the go/no-go judgement and risk ratings are qualitative recommendations.
- **Assumptions:** the owner obtains the missing accounts/keys; the model API stays within caps; free hosting is sufficient.
- **Recommendations:** the go/no-go recommendation, build sequence and copied roadmap below.
- **Unknowns:** Meta app-review specifics, live publishing limit, model cost per post, DPDP obligations before/after 13 May 2027.

## 1. Intent and problem statement (from `intent-statement.md`)

- **Milestone `261217-first-rupee`:** an AI founder runs one Instagram business loop for one owner and one Instagram business, and earns the first real rupee.
- **Long-term product intent:** AI Entrepreneur is an AI-managed business franchise — the user creates an account, provides a niche and idea, connects Instagram, configures AI permissions (No Permission / Ask Every Time / Allow Once / Allow Automatically) and activates the AI, which operates the business within its granted permissions. `261217-first-rupee` is the first-revenue validation milestone, not the full product definition.
- **Loop:** research demand, competitors and gaps with real sources → choose an offer and price → create and self-evaluate content → owner approval queue → publish → measure reach, saves, clicks and sales → propose one evidence-based change → pivot on failure → keep a playbook with decisions and evidence.
- **Fences:** nothing public without owner approval; ₹500 lifetime and ₹10/day model caps; no paid ads; no paid services; no fabricated numbers or revenue; one owner, one Instagram business.
- **Success:** one stranger pays real money for the low-priced PDF/template and receives the product within 30 days of the first published post, with a payment record, a delivery confirmation, and the owner's confirmation that the payer is a stranger and the payment came through this Instagram loop.
- **Stakeholders (`stakeholder-map.md`):** the Owner (single account, final decision on public items), the Buyer (content creators and aspiring founders in India using Hindi/Hinglish), the AI founder (proposes, acts only on an approved visible proposal).

## 2. Market validation summary (from `competitive-analysis.md` and `market-trends.md`)

- India had about 414M Instagram users in early 2025 (DataReportal); Instagram is testing a Reels-first experience in India (Meta Newsroom).
- Competitor landscape: free content; paid India Instagram courses listed ₹1,199–₹8,999; low-priced Hinglish PDF guides listed ₹99–₹149; global AI/scheduling SaaS listed in USD ($19–$69+/month).
- Gap: no affordable Hinglish-first, owner-approved, evidence-driven AI loop; the low-priced guide band suggests a ₹99–₹149 offer fits the market.
- Unknowns: market size in rupees, conversion rates, competitor revenue. Research supports proceeding with constraints, not confirmed demand.

## 3. Feasibility and risk highlights (from `feasibility-assessment.md`, `constraint-register.md`, `raid-log.md`)

- **Verdict:** feasible with constraints. The repo `ai-founder` is Next.js 15 + React 19 + TypeScript + Drizzle ORM over Postgres/PGlite with Vitest/Playwright.
- **Key constraints:** Instagram API publishing requires an Instagram professional account (Instagram Login route, `instagram_business_content_publish`); media at a public URL, JPEG images, 24h container expiry, daily publishing limit read live via `content_publishing_limit`; Razorpay 2% + GST per successful domestic transaction; DPDP Rules 2025 main obligations from 13 May 2027; no paid services/recurring fees; free hosting.
- **Top risks (RAID log):** live accounts/keys (Instagram/Meta, model provider, Razorpay) do not exist yet — the main blocker for go-live; Meta API limits/review; model spend over caps; DPDP compliance; Razorpay onboarding; buyer trust in the 30-day window.

## 4. Scope boundary (from `scope-document.md`, `intent-backlog.md`)

- **In scope (must-have):** research with real sources; offer and price choice; content creation (captions, images, carousels, simple/silent reels — no reels with audio/motion in version one) with self-evaluation; owner approval queue; publishing; measurement; one evidence-based change; playbook; permissions; cost guardrails; one owner, one Instagram business; Razorpay payment + delivery.
- **Out of scope (locked):** multi-user/multi-project; paid ads; DM automation; other platforms; paid services or recurring fees; app-store build; reels with audio/motion; multiple offers; deeper analytics.
- **Proto-units:** PU-01 accounts/keys/connections, PU-02 approval queue & permissions, PU-03 research & offer, PU-04 content creation & self-evaluation, PU-05 publishing & measurement, PU-06 payment & delivery, PU-07 evidence-based change & playbook, PU-08 cost guardrails, PU-09 walking skeleton slice (risk-first), PU-10 later nice-to-haves.
- **Sequencing:** risk-first walking skeleton (connect → draft → approve → publish one post → record), then the rest. Deadline: 30-day verdict window from the first published post.

## 5. Concept visuals (from `wireframes.md`, `user-flow.md`)

- 8 low-fidelity ASCII wireframes: Sign in; Queue (landing, with reject dialog and Edit proposal states); Dashboard (loop status, setup checklist, cap banners); Research & Offer; Published & Metrics (single suggestion slot, delivery pending/recorded/failed, 30-day verdict); Playbook (read-only evidence record); Settings (permissions internal-only + caps + connections); Public product page (buyer pay + download).
- User flows: first-run setup (4 ordered steps, then permissions/caps, then offer acceptance), owner happy path via Queue, edit/reject flows, permission fence, buyer flow with payment/delivery states, edge flows.
- Accessibility baseline: WCAG 2.1 AA; responsive web (desktop-first review, mobile quick approvals); follow the repo's existing component styles.

## 6. Team plan (from `team-assessment.md`, `skill-matrix.md`, `mob-composition.md`)

- One stream-aligned team: Owner (product decisions, only approver of public items, two batch approvals/week) + OpenCode AI implementer (continuous), with ChatGPT as advisory Director for routine reviews/decisions.
- No external partners or contractors; no competing initiatives.
- Skills gap: Instagram/Meta API experience — time-boxed spike before the walking skeleton; Razorpay integration docs-driven.

## 7. Go/no-go recommendation

**Go — proceed to Inception with constraints.** The scope is clear, the architecture is feasible inside the fences, the market evidence supports the low-priced Hinglish guide offer with unknowns marked, and the plan is a thin risk-first walking skeleton. The only hard gate for live operation is the owner obtaining the Instagram professional account + Meta app, model-provider API key and Razorpay account; until then build against stub seams and complete the Meta API spike first.

**First action after handoff:** confirm accounts/keys checklist with the owner and run the Instagram/Meta API spike before the walking skeleton (PU-09).
