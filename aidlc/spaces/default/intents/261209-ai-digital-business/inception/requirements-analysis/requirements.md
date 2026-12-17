# Requirements — AI Entrepreneur (v1, revised)

Derived from the confirmed full-PRD scope and revised after the product-lead review. Every requirement traces to a source; every one is testable.

## Sources

- [intent] `ideation/intent-capture/intent-statement.md`
- [scope] `ideation/scope-definition/scope-document.md`
- [backlog] `ideation/scope-definition/intent-backlog.md` (B1–B37)
- [prd] Pasted "AI Entrepreneur" PRD, §1–§20
- [codekb] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/`
- [practices] `inception/practices-discovery/team-practices.md`
- [review] Product-lead review of 2026-12-12 (8.5/10; criticals resolved here)
- [audit] `verification/architecture-audit-vs-prd.md`

## 0. Governing principle — quality first, finance second

The product is judged by the quality of its work, not by how little it spends. The ₹500 lifetime and ₹10/day caps are **experimental validation guards**, not a quality target. The system must:

- never silently downgrade a model, renderer or research provider to save money;
- use the best available provider for each task;
- support multiple providers and models, switchable without an app rewrite;
- show the cost and expected benefit before an expensive operation;
- pause new billable operations at a cap and ask the owner to invest or wait;
- measure quality independently of cost: research accuracy, content quality, visual output, conversion potential and business performance.

## 1. Functional requirements

### FR1 — Projects and tenancy
- **FR1.1** Create, list, switch, pause and resume projects; each is an independent Instagram business.
- **FR1.2** Every project-owned record carries a project identifier; no query, endpoint, agent or job returns another project's data.
- **FR1.3** Project lifecycle: Not Started, Initializing, Active, Working, Waiting for Approval, Waiting for Trigger, Paused, Error. Pausing never deletes data or disconnects Instagram.
- **FR1.4** The owner can change a project's business model without rewriting history.

### FR2 — Business Brain
- **FR2.1** The Brain loads identity, objectives, memory, strategy, campaigns, tasks and recent performance before answering.
- **FR2.2** Evidence discipline:
  - **Facts** require a named source or a measured fact.
  - **Estimates** state their assumptions and range.
  - **Hypotheses** are labelled as hypotheses.
  - **Creative suggestions** are allowed, but never presented as proven facts.
- **FR2.3** Every important decision records objective, hypothesis, evidence, expected outcome, actual execution, actual result, evaluation and next action.
- **FR2.4** The Brain can prepare exactly one plan change for the owner to approve.

### FR3 — Agents and workflow
- **FR3.1** Ten agent roles: Market Researcher, Business Strategist, Affiliate Intelligence, Content Strategist, Creative Director, Content Producer, Growth Marketer, DM Sales, Financial Analyst, Learning Agent.
- **FR3.2** An event selects the agent(s) that handle it; not every agent runs for every event.
- **FR3.3** The 12-stage workflow is persistent and ordered: **Discover → Research → Evaluate → Decide → Plan → Create → Distribute → Acquire → Convert → Measure → Learn → Optimize.** Completed work is not restarted.
- **FR3.4** Every model call is metered and refused before execution if it would exceed a cap.
- **FR3.5** Provider selection is **quality-driven**: the best available model, video/image generator or research provider for the task. Cost never silently downgrades output.
- **FR3.6** Model, video, image and research providers sit behind interfaces; a provider can be switched by configuration without rewriting the app.
- **FR3.7** Before an expensive operation, the system shows its estimated cost and expected benefit. **"Proceed" authorises only that one operation**, records the owner's decision and the estimate in the audit, and **does not raise the cap**; a cap change is a separate, explicit, audited setting.

### FR4 — Market and strategy
- **FR4.1** Market research returns customer problems, demand, competitors, trends and gaps, each with a source.
- **FR4.2** Affiliate discovery returns ranked programs with commission, payout terms, cookie window and a source; nothing is fabricated.
- **FR4.3** The strategy states model, positioning, target customer, pricing, costs and next actions, with at least two alternatives considered.
- **FR4.4** Research uses a search provider behind an interface. **SearXNG (or another supported web-search implementation) is the primary provider; DuckDuckGo Instant Answers is a supplementary source** — it does not return full web results. A factual claim needs a fetched source.

### FR5 — Content studio
- **FR5.1** A content plan (pillars, calendar, campaigns) is tied to an objective.
- **FR5.2** The producer creates captions, images, carousels and reels; a reel is rendered media, not a script.
- **FR5.3** **Canva Pro is the preferred design/template integration** (PNG/MP4 export through its asynchronous export API). **Local rendering is the fallback** and the app must work without a Canva subscription. **Gemini Omni 1.2 Flash (`gemini-omni-1.2-flash`) is an optional video-generation provider, enabled only with budget approval.** Canva integration is **conditional on successful OAuth, API entitlement and export testing**; local rendering is the guaranteed production path and an **availability fallback, not a cost downgrade**. Premium Canva elements require a qualifying subscription; the requirement does not assume they are free.
- **FR5.4** Every item is evaluated for hook, relevance, brand, quality and CTA before the owner sees it.
- **FR5.5** Every affiliate post carries its own disclosure on line 1.

### FR6 — Instagram
- **FR6.1** One professional account per project; the token is encrypted at rest, never logged, and re-authorised when it expires.
- **FR6.2** Approved posts, reels and carousels publish through the official API; failures are visible and retry-safe.
- **FR6.3** Three click sources are kept separate: **native Instagram media insights** (reach, saves, comments), **Story link clicks** where that endpoint supports them, and **our own `/go/<token>` redirect clicks**. There is **no universal per-post click metric**; an account-level change is never attributed to one item without evidence.
- **FR6.4** Webhooks and DM automation work only where Meta permissions allow; the ordinary 24-hour messaging window is respected. Ad-originated exceptions are out of scope because paid ads are out of scope.
- **FR6.5** A disconnected, expired or reconnecting connection shows a banner and blocks publishing until the owner reconnects.

### FR7 — Monetization and integration paths
- **FR7.1** **Affiliate discovery** is manual or API-assisted; **link creation** uses a tracked redirect (`/go/<token>`). If a program provides no API, the owner supplies the link and the app still tracks the click.
- **FR7.2** **A listing** shows what is sold, the price, what the buyer receives and the checkout link.
- **FR7.3** **Checkout and confirmation**: the payment provider creates the checkout and confirms payment by signed webhook; a replayed webhook cannot create a second sale.
- **FR7.4** **Delivery**: a paid buyer receives the file through a private, expiring, download-limited link.
- **FR7.5** **Refunds** are provider-reported and reverse the named sale; the AI never issues a refund.
- **FR7.6** **Affiliate commission imports** come from the program's report or an owner-supplied CSV; an estimate is never counted as confirmed income.
- **FR7.7** A **content-creation deal** records deliverables, approval and an owner-confirmed payment; no automated invoicing in v1.
- **FR7.8** **DM sales** qualify, answer and share only approved links.

### FR8 — Financial intelligence and caps
- **FR8.1** Revenue, confirmed commissions, expenses and profit are tracked per project and aggregated for the portfolio.
- **FR8.2** Estimated and confirmed money are kept separate; no estimate counts as revenue.
- **FR8.3** ROI and campaign attribution are computed from recorded facts; an unprofitable campaign is named.
- **FR8.4** **Caps**: ₹500 lifetime **across the portfolio** and ₹10/day **per project**, enforced before every call.
  - A call reserves its estimated cost atomically before it runs; concurrent calls and retries share the reservation, so two calls cannot both pass the same remaining budget.
  - At the daily cap, that project's calls stop until 00:00 IST and the owner is told.
  - At the ₹500 lifetime cap, **all new AI calls stop**, existing data and scheduled records are preserved, the exact reason is shown, and lifetime spend plus remaining budget are displayed. The cap is never exceeded silently.
  - The cap is the only hard stop; it pauses work, it does not delete it.
  - **FR8.5** Caps are configurable. ₹500 lifetime and ₹10/day are **test defaults**, not architecture constants.
  - **FR8.6** At a cap, new billable operations pause and the owner is asked. The owner has exactly three choices: **wait** (no calls until reset), **approve one over-cap operation** (recorded in the audit with its estimate), or **raise the cap** (a separate, explicit, audited setting change). Nothing else is unblocked, and the output is never silently downgraded.
  - **FR8.7** Quality is evaluated independently of cost; a cheaper provider is chosen only when its quality is equal or better.
  - **Provider billing**: a consumer Google AI Pro plan does not pay for programmatic Gemini API calls. The API needs its own paid tier with a **$5 minimum prepayment**; video uses `gemini-omni-1.2-flash`. **The $5 prepayment and any taxes or currency conversion count toward the ₹500 lifetime cap.**

### FR9 — Learning and autonomy
- **FR9.1** The playbook stores patterns with evidence and confidence; a retired pattern is kept.
- **FR9.2** On failure the AI changes one thing (offer, format or angle), records why and keeps going; a niche change needs owner approval; it asks after three failed changes.
- **FR9.3** Three modes, defined precisely:
  - **Advisory** — the AI researches and recommends; the owner executes.
  - **Assisted** — the AI prepares actions and requests approval before execution.
  - **Autonomous** — the AI researches, plans, creates drafts, analyses results and optimises internal workflows without a tap. **Public actions still require an owner decision under M1**: nothing posts, replies, lists, prices or agrees without approval.

### FR10 — Interface, approvals and versioning
- **FR10.1** The portfolio opens first: all projects, combined money, reach, weakest gate and the waiting count.
- **FR10.2** One cross-project Approvals surface shows caption, disclosure, listing, price, link and plan/niche changes.
- **FR10.3** The project screen shows performance, the Open-only queue, the Brain, the Instagram connection and the budget.
- **FR10.4** The create-project screen captures:
  - **Mode A — new business**: name and niche; the AI researches and may challenge the niche.
  - **Mode B — existing account**: connect a professional account first; the AI reads posts, reels, insights and offers.
  - **Business model**: Affiliate / Digital product / Content creation / **Both** — "Both" means affiliate and/or digital product alongside content revenue; each item is still a separate decision.
- **FR10.5** The UI is usable on phone and laptop, keyboard-navigable, WCAG 2.1 AA contrast, with reduced-motion support.
- **FR10.6** **Approval history is versioned**: an approval applies to a specific item version (content hash). Any edit — caption, disclosure, price, link, listing or DM response — invalidates that approval and returns the item to Waiting for Approval.

### FR11 — Security, privacy and reliability
- **FR11.1** One owner account; argon2id passwords; sessions expire; sign-in is rate-limited.
- **FR11.2** Credentials are encrypted; no secret appears in a log or a client bundle.
- **FR11.3** Webhooks are signature-verified and idempotent; a replayed payment cannot become a second sale.
- **FR11.4** Every public action is audited with actor, time and reason.
- **FR11.5** **Data privacy**: collect only what the business needs; define retention per data type; support export and deletion on request; restrict customer and lead data by project; encrypt at rest and in transit; never place customer data in a log.

### FR12 — Operations
- **FR12.1** The app runs on free hosting with a free database; no paid service or recurring fee is introduced. Existing personal Canva Pro and Google AI Pro plans are inputs, not new project fees.
- **FR12.2** **Backups** (Supabase Free has no automatic daily backups): a scheduled database export, encrypted off-site storage, success/failure records, a missed-schedule alert, and a tested restoration procedure.
- **FR12.3** Two builders collaborate through a branch and a pull-request review before merging to `main`.

## 2. Non-functional requirements

| ID | Requirement | Test |
|---|---|---|
| NFR1 | Project isolation: no cross-project read is possible | Isolation test on every repository query |
| NFR2 | Portfolio loads in < 2s at **p95, warm request**, on a fixed 4-project dataset on the free host; cold start is measured and reported separately | Browser timing test with a seeded 4-project fixture |
| NFR3 | **An API request returns a visible status within 60s. Long jobs (video render, research) run asynchronously with progress, timeout, failure and retry states.** | Async job test |
| NFR4 | Lifetime spend ≤ ₹500; daily spend ≤ ₹10/project, including concurrency | Reservation/cap test |
| NFR5 | WCAG 2.1 AA; visible focus; labelled controls; reduced motion | axe + keyboard pass |
| NFR6 | ≥ 80% line coverage; `npm run ci` green before merge | CI |
| NFR7 | No secret in a log, a bundle or a screenshot | No-secrets test |
| NFR8 | Model, search, payment, platform and renderer behind interfaces | Stub-seam tests |
| NFR9 | Backups: export, encrypted off-site, record, alert, restore drill | Restore test |
| NFR10 | Quality is measured independently of cost: research accuracy, content quality, visual output, conversion potential and business performance | Quality rubric + sampled evaluation |
| NFR11 | A provider can be switched by configuration; the suite proves it with a stub provider | Provider-switch test |

## 3. Constraints

- **Quality first, finance second.** ₹500 lifetime across the portfolio and ₹10/day per project are validation guards; the architecture supports a higher budget later without a rewrite.
- One owner account; two builders; no other users until v1 earns.
- Instagram only; free hosting; no paid services or recurring fees.
- Nothing public without an owner decision (M1).
- The niche is the owner's; the business model is chosen at creation.
- Veo 3.1 on the Gemini API was shut down 2026-10-22; Gemini Omni Flash is the video path.
- Existing Google AI Pro and Canva Pro plans are permitted as inputs; the app must work without Canva Pro, with local rendering.

## 4. Out of scope

Other social platforms, paid ads, app-store builds, other users, automated invoicing, enterprise workspace features.

## 5. Acceptance test plan (PRD §19)

| ID | Test |
|---|---|
| AT1 | The owner creates an account |
| AT2 | The owner creates multiple projects |
| AT3 | The owner chooses a niche |
| AT4 | The AI initialises the project Business Brain |
| AT5 | The AI researches the market |
| AT6 | The AI identifies customer segments |
| AT7 | The AI analyses competitors |
| AT8 | The AI evaluates monetisation |
| AT9 | The AI creates a business strategy |
| AT10 | The AI discovers affiliate products |
| AT11 | The AI develops a content strategy |
| AT12 | The AI creates reels, posts, images and captions |
| AT13 | The owner connects an Instagram professional account |
| AT14 | The AI prepares DM automation |
| AT15 | The owner approves required actions |
| AT16 | The AI publishes and executes authorised workflows |
| AT17 | The AI tracks real performance data |
| AT18 | The AI analyses confirmed conversions and revenue |
| AT19 | The AI learns from campaign outcomes |
| AT20 | The AI improves its next decisions |
| AT21 | The owner pauses and resumes a project |
| AT22 | Project memory remains intact |
| AT23 | Multiple projects operate independently |
| AT24 | The global dashboard aggregates their performance |
| AT25 | Concurrent AI calls cannot exceed the budget |
| AT26 | The ₹500 lifetime cap stops all new AI calls |
| AT27 | Editing an approved item invalidates its approval |
| AT28 | A replayed payment webhook does not create a duplicate sale |
| AT29 | A refund reverses the correct sale |
| AT30 | Download links expire and enforce the download limit |
| AT31 | Instagram reconnection restores publishing |
| AT32 | Cross-project isolation holds across queries, jobs and storage |
| AT33 | The daily backup restores |
| AT34 | Customer-data export and deletion work |
| AT35 | Quality is evaluated independently of cost |
| AT36 | A provider switch works by configuration, with no app rewrite |
| AT37 | At a cap, new billable operations pause and the owner is asked; output is not downgraded |
| AT38 | Content production works with Canva disabled: local rendering produces a reel and a carousel |

## 6. Traceability (individual)

| Requirement | PRD | Backlog | Acceptance |
|---|---|---|---|
| FR1.1 | §2, §3 | B1, B2, B5 | AT2, AT21, AT23 |
| FR1.2 | §15 | B1 | AT23, AT32 |
| FR1.3 | §3 | B5 | AT21 |
| FR1.4 | §2.2 | B3a | AT2 |
| FR2.1 | §4 | B7 | AT4 |
| FR2.2 | §4, §18 | B7 | AT5, AT19 |
| FR2.3 | §11 | B8 | AT19, AT20 |
| FR2.4 | §4, §14 | B10 | AT15 |
| FR3.1 | §6 | B11–B32 | AT5–AT12 |
| FR3.2 | §5 | B9 | AT5 |
| FR3.3 | §7 | B15 | AT11 |
| FR3.4 | §14 | B37 | AT18 |
| FR4.1 | §6.1 | B11 | AT5, AT6, AT7 |
| FR4.2 | §6.3 | B13 | AT10 |
| FR4.3 | §6.2 | B12 | AT9 |
| FR4.4 | §15 | B14 | AT5 |
| FR5.1 | §10 | B16 | AT11 |
| FR5.2 | §10 | B18 | AT12 |
| FR5.3 | §10 | B19, B20 | AT12, AT38 |
| FR5.4 | §10 | B21 | AT12 |
| FR5.5 | §9 | B27 | AT16 |
| FR6.1 | §8 | B22 | AT13 |
| FR6.2 | §8 | B23 | AT16 |
| FR6.3 | §8 | B24 | AT17 |
| FR6.4 | §8, §9 | B25 | AT14 |
| FR6.5 | §8 | B22, B26 | AT13, AT31 |
| FR7.1 | §9 | B27 | AT10, AT16 |
| FR7.2 | §9 | B28, B31 | AT15 |
| FR7.3 | §9 | B28 | AT18 |
| FR7.4 | §9 | B28 | AT18, AT30 |
| FR7.5 | §9 | B28 | AT18, AT29 |
| FR7.6 | §12 | B30 | AT18 |
| FR7.7 | §9 | B28a | AT18 |
| FR7.8 | §9 | B29 | AT14 |
| FR8.1 | §12 | B30 | AT18, AT24 |
| FR8.2 | §12 | B30 | AT18 |
| FR8.3 | §12 | B30 | AT18 |
| FR8.4 | §14 | B37 | AT18, AT25, AT26 |
| FR9.1 | §11 | B32 | AT19 |
| FR9.2 | §3 | B33 | AT20 |
| FR9.3 | §14 | B34 | AT15 |
| FR10.1 | §13 | B2 | AT24 |
| FR10.2 | §13 | B2, B17 | AT15 |
| FR10.3 | §13 | B2, B3 | AT22 |
| FR10.4 | §2.2 | B3 | AT2, AT3 |
| FR10.5 | §13 | B35 | AT1 |
| FR10.6 | §11, §14 | B8 | AT15, AT27 |
| FR11.1 | §16 | B6 | AT1 |
| FR11.2 | §16 | B35 | AT1 |
| FR11.3 | §16 | B28 | AT18, AT28 |
| FR11.4 | §16 | B35 | AT15 |
| FR11.5 | §16 | B35 | AT22, AT34 |
| FR12.1 | §15 | B36 | AT24 |
| FR12.2 | §16 | B36 | AT22, AT33 |
| FR12.3 | §15 | B36 | AT1 |
| NFR1 | §15 | B1 | AT23, AT32 |
| NFR2 | §13 | B2 | AT24 |
| NFR3 | §13 | B9 | AT17 |
| NFR4 | §14 | B37 | AT18 |
| NFR5 | §13 | B35 | AT1 |
| NFR6 | §18 | B36 | all |
| NFR7 | §16 | B35 | AT1 |
| NFR8 | §15 | B14, B36 | AT5, AT18 |
| NFR9 | §16 | B36 | AT33 |
| FR3.5 | §18 | B36 | AT35 |
| FR3.6 | §15 | B36 | AT36 |
| FR3.7 | §14 | B37 | AT15, AT37 |
| FR8.5 | §14 | B37 | AT26, AT37 |
| FR8.6 | §14 | B37 | AT37 |
| FR8.7 | §14 | B36 | AT35 |
| NFR10 | §14, §18 | B36 | AT35 |
| NFR11 | §15 | B36 | AT36 |

> The product-lead reviews of 2026-12-12 are traceability sources for FR2.2, FR5.3, FR6.3, FR8.4, FR10.6, FR11.5, AT25–AT34 and the quality-first principle (FR3.5–3.7, FR8.5–8.7, NFR10–11, AT35–AT37).

## Assumptions & Open Questions

- **A1:** M3 ("one user") permits multiple projects for the same owner.
- **A2:** The $5 Gemini API prepayment, plus taxes and currency conversion, counts toward the ₹500 lifetime cap and is the only new one-time spend.
- **A3:** Canva Pro is permitted as an existing input, subject to OAuth, API entitlement and export testing; the app must work without it via local rendering.
- **A4:** Each project has its own Instagram professional account.
- **A5:** The lifetime cap is one portfolio cap, not one per project.
- **A6:** Affiliate programs without an API are handled by owner-supplied links and manual commission imports.
- **A7:** Quality is the target; the ₹500/₹10 caps are experiment guards, and the owner may raise them after the product proves value. The system pauses and asks; it never downgrades silently.
