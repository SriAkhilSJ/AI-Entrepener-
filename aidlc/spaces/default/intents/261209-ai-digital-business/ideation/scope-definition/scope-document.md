# Scope Document — AI Entrepreneur

**Confirmed:** 2026-12-12. **Scope:** the full "AI Entrepreneur" platform, not a single-project slice.

## Sources

- [intent] `ideation/intent-capture/intent-statement.md` — the intent: one user, Instagram, the owner approves, ₹100–500 total.
- [desc] Initial description: an AI that discovers opportunities, creates digital products, markets on Instagram, sells, delivers, and improves itself; the owner approves before anything is sold.
- [owner] "Not stopping. Improving." — failure must pivot, not idle.
- [owner] "Affiliate market — not added" — affiliate is a v1 revenue path.
- [owner] "We are building an AI which is focused to handle business or earning money."
- [prd] Pasted "AI Entrepreneur — Autonomous Multi-Project Business Operating System", sections 1–20.
- [memory:M1] NEVER let the AI post, reply, list or sell anything without an approval.
- [memory:M2] NEVER add paid services, paid hosting or recurring fees to version one.
- [memory:M3] NEVER build beyond one user until version one has earned money.
- [audit] `verification/architecture-audit-vs-prd.md` — present build is a single-project core, ~25–30% of the PRD.
- [feasibility] `ideation/feasibility/feasibility-assessment.md`, `constraint-register.md`.

## 1. What we are building

A two-level product:

1. **The Main Application** — the owner's cockpit: all projects, create project, active/paused, combined revenue, expenses and profit, project performance, AI activity, notifications, global settings.
2. **A Project** — one independent Instagram business with its own Business Brain, agents, Instagram connection, memory, campaigns, customers and financial records.

The product is the *portfolio of businesses*, not one business. The AI behaves like an owner: it researches, decides, creates, markets, sells, measures and learns.

**The business model is chosen by the owner at first project creation** — not fixed by the product. The four choices are:

| Choice | What it means |
|---|---|
| **Affiliate** | The project promotes other people's products and earns commission. No product to make, no delivery, no refunds. |
| **Digital product** | The project makes and sells its own file — guide, template, prompt pack. Checkout, delivery and refunds are the project's. |
| **Content creation** | The project earns from the content itself — sponsored posts, brand deals, or a paid content service. |
| **Both** | Affiliate and/or digital product alongside content-led revenue. The default recommendation is Both, affiliate first. |

The choice sets the project's earning path, its approval card, its financial model and the agents it needs first. The owner can change it later, and the change applies from the next run without rewriting history.

**The niche is the owner's.** It is set at project creation — typed, or picked from the AI's three candidates — and it changes only when the owner approves a change. The AI may propose a different niche with evidence; it never switches silently. On failure it changes one thing — **offer, format or angle, not the niche** — records why, and keeps going.

## 2. Scope boundary

### 2.1 In scope

| Area | What is included (PRD §) |
|---|---|
| Application structure | Main dashboard; create/switch projects; project isolation everywhere (§2, §15) |
| Project creation | Mode A (new niche → research and challenge), Mode B (connect an existing account → analyse real data), and the **business-model choice** (Affiliate / Digital product / Content creation / Both) on first creation (§2.2) |
| Lifecycle | Start / Pause / Resume with the eight real states (§3) |
| Business Brain | Always-ready context, reasoning, memory, next-best-action, evidence and confidence (§4) |
| Agents | Market Researcher, Business Strategist, Affiliate Intelligence, Content Strategist, Creative Director, Content Producer, Growth Marketer, DM Sales, Financial Analyst, Learning Agent (§6) |
| Workflow | The 12-stage lifecycle with a persistent stage (§7) |
| Instagram | OAuth, professional account, publish, insights, comments, messaging, webhooks, DM automation, rate limits, retries (§8) |
| Monetization | The model the owner picked at creation — Affiliate, Digital product, Content creation, or Both; DM-driven selling where the model allows (§9) |
| Content Studio | Research, planning, production (reels, scripts, images, carousels, stories), evaluation, approval (§10) |
| Memory | Per-project memory and the decision record: objective → hypothesis → evidence → expected → actual → result → evaluation → next (§11) |
| Finance | Revenue, confirmed commissions, expenses, profit, ROI, attribution; estimated and confirmed kept separate (§12) |
| Interface | Main navigation and the project navigation screens (§13) |
| Autonomy | Advisory / Assisted / Autonomous. **Nothing posts, replies, lists, prices or agrees without an owner decision.** Autonomy covers research, drafting, scheduling proposals and other non-public work; spending, commitments, sensitive contact and irreversible actions always need approval (§14). |
| Security | Auth, encrypted credentials, isolation, validation, prompt-injection defence, rate limits, audit log, webhooks, idempotency, emergency stop (§16) |

### 2.2 Out of scope

- Any social platform other than Instagram (§1).
- Paid advertising.
- App-store builds.
- Serving any user other than the owner until v1 has earned (M3).
- Enterprise workspace complexity; this is one owner's portfolio, not a multi-tenant SaaS for customers.
- Anything illegal, political, religious, defamatory, or promising guaranteed income.
- Fabricated market research, revenue, or "working" integrations (§18).

### 2.3 What is not a scope cut

The full platform is the scope. The team's **walking-skeleton** practice sets the *first working slice*: one project running the whole loop — create → brain → research → content → approve → publish → sale → measure → learn — before the breadth is filled in. That is build order, not a reduction of scope.

Q6's phrase "before earning" describes the deliverable: the platform is the product, not a revenue experiment. It does not forbid earning during the build — the first working slice runs the whole loop and may earn as soon as it is connected.

## 3. Constraints that shape the build

| Constraint | Effect |
|---|---|
| ₹100–500 one-time; no new recurring fees (M2) | Free hosting, free database tier, no new subscriptions. The one-time **$5 Gemini Prepay deposit** fits. Google AI Pro and Canva Pro are pre-existing personal subscriptions, not new project fees. |
| Spend caps enforced in code | **₹500 lifetime across the portfolio** and **₹10/day per project** of model spend, checked before every model call; the lifetime cap is the only hard stop (Q5). |
| One user until v1 earns (M3) | The owner is the only account. Multiple **projects for the owner** are in scope; other users are not. |
| Approval before anything public (M1) | The approval queue is the gate for posts, replies, listings, prices, offers and affiliate agreements. |
| Instagram only | All acquisition and delivery of attention is Instagram. |
| Free hosting | Vercel or Render free tier; a free Postgres; a cron tick. No paid infrastructure. |
| Model and video | Google AI Pro → Gemini API ($10/month credit, $5 deposit); **Gemini Omni Flash** for video at ~$0.07–$0.10/sec (≈14 ten-second 720p clips/month). Veo 3.1 on the Gemini API was shut down 2026-10-22. |
| Design | Canva Pro (brand templates, MP4/PNG export). |
| Research | DuckDuckGo via an open-source client; SearXNG optional. |
| GitHub Education | Useful for hosting/Azure credit; it provides **no video API**. |

## 4. Success metrics

The product is proven only by real business outcomes, not screens:

1. **A first project runs the whole loop** and publishes approved content.
2. **A second project runs independently** with no data, credential or money leakage.
3. **Money is received** through the project's chosen model: an affiliate commission, a confirmed product sale, or content-led revenue.
4. **The 24-item acceptance test** in PRD §19 passes (account, projects, niche, brain, research, segments, competitors, monetisation, strategy, affiliate discovery, content strategy, reels/posts/images/captions, Instagram connect, DM automation, approvals, publishing, real performance, conversions, learning, improvement, pause/resume, memory, independence, global dashboard).
5. **No public action without approval**, and **no fabricated claim or revenue** at any point.

## 5. Dependencies and ordering

Dependency-first, because tenancy is the spine:

1. Project entity, `project_id` on every record, isolation, main dashboard.
2. Business Brain context and memory.
3. Agent runtime and lifecycle.
4. Market intelligence and the chosen model's discovery — affiliate programs, product ideas, or sponsors.
5. **Monetization path for the chosen model** — affiliate link, checkout/delivery, or sponsor deal. This is the first earning path and comes before more content breadth.
6. Content studio.
7. Instagram publishing and insights.
8. DM automation (highest ban risk, last, gated behind the runbook).
9. Financial intelligence and learning.

## 6. Risks and open questions

| # | Risk | Mitigation |
|---|---|---|
| R1 | **M3 vs multiple projects** — "one user" may be read as one business | Record that M3 forbids other *users*, not other *projects* for the owner; confirm at the gate |
| R2 | **Tenancy leakage** across projects | `project_id` everywhere, query scoping, isolation tests |
| R3 | **DM automation ban** | Last, with a written recovery runbook and Meta policy check |
| R4 | **Razorpay keys still empty** | Add test keys before the own-product path; affiliate can earn without them |
| R5 | **Instagram token leaked** | Rotate before any live work; store only in the app, encrypted |
| R6 | **Gemini/video cost** | $10/month credit; Omni Flash ~$0.07–$0.10/sec (≈14 ten-second clips/month); per-project cap enforced in code |
| R7 | **Canva API billing** | Verify before making it a runtime dependency; template video can fall back to local rendering |
| R8 | **Free-host limits** | One deployable, Postgres queue, no Redis/S3/second service; **offload reel rendering to Canva/Gemini, not local CPU** |
| R9 | **A second project needs its own Instagram account** | The owner creates and authorises one professional account per project; a project without one stays **not connected** and cannot publish |
| R10 | **DM automation ban** | Gate behind a written Meta-policy check, app review (messaging permissions), B26's runbook, and the per-project spend cap — before switch-on |
| R11 | **Content-creation model has no automated checkout** | v1 records a sponsor/brand deal with deliverables and an owner-confirmed payment; no automated invoicing |

## Assumptions & Open Questions

- **A1:** M3 ("one user") permits multiple projects for the same owner. If not, tenancy is blocked and the scope must return to a single project.
- **A2:** The $5 Gemini Prepay deposit counts as the one-time ₹100–500 spend and is acceptable.
- **A3:** Canva Pro's API usage stays within the plan; if it bills per export, template video falls back to local rendering.
- **A4:** GitHub Education is treated as hosting/Azure credit only, not as a source of a video API.
- **A5:** The owner rotates the leaked Meta secret, Instagram tokens and Velona key before live use.
- **A6:** Each project needs its own Instagram professional account; the owner creates and authorises it.
- **A7:** "Content creation" earns through sponsor/brand deals recorded with deliverables and an owner-confirmed payment; automated invoicing is out of v1.
- **A8:** The ₹500 lifetime and ₹10/day caps are enforced per project in code, not only written down.
