# Constraint Register

Upstream inputs: `intent-statement.md`, `competitive-analysis.md`, `market-trends.md`, `build-vs-buy.md`.

## Evidence classification

- **Verified findings:** platform rules, fee rates and regulatory dates below are sourced in `market-trends.md` and `competitive-analysis.md` (accessed 2026-12-18); the owner's constraints come from `intent-statement.md` (Q1–Q14 answers).
- **Estimates:** none.
- **Assumptions:** that the owner will create a professional Instagram account and required accounts/keys; that free-tier hosting remains sufficient for the 30-day loop.
- **Recommendations:** the "How the constraint is handled" column is the agent's recommendation for the later design stages.
- **Unknowns:** exact Meta review steps at build time; live publishing limit; DPDP obligations before/after 13 May 2027; actual model spend per post.

## Technical constraints

| ID | Constraint | Source | How the constraint is handled (recommendation) |
|---|---|---|---|
| TC-01 | Instagram API publishing works only with an Instagram professional (Business/Creator) account, never a personal account | Meta for Developers, Content Publishing (`market-trends.md`) | Owner creates a professional account; use Instagram Login route (no Facebook Page required) |
| TC-02 | Instagram Login route needs `instagram_business_basic` and `instagram_business_content_publish`; media must be at a public URL; images JPEG; container expires in 24 h | Meta docs; Preflight.social; LotSocial (`market-trends.md`) | Publish flow prepares media at a public URL, publishes within 24 h, handles expiry as an error |
| TC-03 | Meta docs conflict on daily publishing limit (100 vs 50 per rolling 24 h); live limit via `content_publishing_limit` | Preflight.social; LotSocial (`market-trends.md`) | Read the live limit before scheduling; cap daily publishes well below it |
| TC-04 | Standard access works for the app's own accounts; other people's accounts need Advanced access, App Review and Business Verification | Status 200 Uploads (`market-trends.md`) | Version one uses only the owner's account; no review needed for other accounts |
| TC-05 | Page Publishing Authorization can block publishing on accounts connected to a Page | Meta for Developers (`market-trends.md`) | On Instagram Login route no Page is needed; surface PPA block clearly if it occurs |
| TC-06 | Existing repository stack: Next.js 15, React 19, TypeScript, Drizzle ORM, Postgres/PGlite, Vitest, Playwright, Node >=22 | Repository `package.json` (Q3 answer C) | Build in the existing repo; keep tests in the existing tool chain |
| TC-07 | No paid services, paid hosting or recurring fees in version one; free hosting (Vercel preferred, Render acceptable) | `intent-statement.md` (M2, M5, M6); Q6 answer A | Use free hosting/free-tier or local database; avoid USD recurring SaaS |
| TC-08 | Razorpay domestic 2% platform fee + 18% GST per successful transaction, no setup/AMC | Razorpay pricing (`market-trends.md`) | Use per-transaction payment links/checkout; record fee in measurement |
| TC-09 | Model spend capped at ₹10/day and ₹500 lifetime | `intent-statement.md` (desc), Q4 answer A | Meter every model call; hard stop at caps; test against stubs |
| TC-10 | Live external calls are never made in tests | `team.md` Testing Posture | Keep stub seams for model, Instagram and payment clients |

## Organizational constraints

| ID | Constraint | Source | How the constraint is handled (recommendation) |
|---|---|---|---|
| OC-01 | One owner account and one Instagram business only; no multi-project platform or other user accounts | `intent-statement.md` (Q8, M3) | Design for one owner; reject multi-tenant scope |
| OC-02 | Two people build the project; every product decision and approval is the owner's | `team.md` | Keep approvals explicit; one owner reviewer queue |
| OC-03 | Owner available for two batch approvals a week covering about three posts a week | `intent-statement.md` (Q6) | Queue content in batches; one approval pass approves queued items |
| OC-04 | No change freeze; no competing priority reported; owner has no time-sensitive external trigger | `feasibility-questions.md` Q5 answer A; `intent-statement.md` (Q11) | Proceed on the owner's chosen start; 30-day verdict window from first published post |
| OC-05 | Live accounts and keys (Instagram/Meta, model provider, payment) do not exist yet | `intent-statement.md` (Q9); `feasibility-questions.md` Q7 answer A | Build against stubs; live path starts once the owner supplies the accounts and keys |

## Regulatory constraints

| ID | Constraint | Source | How the constraint is handled (recommendation) |
|---|---|---|---|
| RC-01 | India DPDP Act 2023 and DPDP Rules 2025: notice, consent, purpose limitation, data minimisation, security safeguards, breach intimation, retention/erasure; main obligations from 13 May 2027 | PIB, MeitY, Infofacility, Cybersecurity Database (`market-trends.md`) | Keep data to the owner's account and buyer payment/delivery records; minimal collection; document purpose; secure access; plan erasure |
| RC-02 | DPDP reasonable security safeguards include encryption/masking, access control, logs and monitoring, backups; at least one year of log retention | DPDP Rules 2025 summaries (`market-trends.md`) | Apply access control and logging; keep logs per rule |
| RC-03 | Meta platform policy: publish only through approved API to a professional account; AI-generated content flag where applicable; no DM automation in scope | Meta docs; LotSocial (`market-trends.md`); `intent-statement.md` (Q8) | Use Graph API publishing; keep owner approval; no DM automation; mark AI-generated where the API provides the flag |
| RC-04 | Nothing posted, replied to, listed or sold without owner approval; no paid ads; no fabricated numbers or revenue | `intent-statement.md` (M1, M4, desc) | Approval queue is mandatory before any public action; evidence recorded for every number |

## Budget and timeline constraints

| ID | Constraint | Source | How the constraint is handled (recommendation) |
|---|---|---|---|
| BC-01 | ₹100–500 one-time tooling budget; prefer free | `project.md` Mandated (M5) | Use free tiers; one-time spend only within budget |
| BC-02 | Verdict measured over 30 days from the first published post; payment date and delivery confirmation both within 30 days | `intent-statement.md` (Q5, Q13) | Track the 30-day window in measurement; pivot rule at the end |
| BC-03 | Paying buyer must be a stranger (not owner or known person) and payment through this Instagram loop; evidence = payment record + delivery confirmation + owner confirmation | `intent-statement.md` (Q12) | Record payment, delivery and owner confirmation in the playbook |

## Constraints summary for downstream stages

- Professional Instagram account + Instagram Login publishing route; owner approval before any public action.
- Free hosting/database and usage-based payment (Razorpay 2% + GST) and model API inside ₹500 lifetime / ₹10/day caps; no recurring subscriptions.
- One owner, one Instagram business; no DM automation, no paid ads, no other platforms.
- Minimal personal data, DPDP-aware design, 30-day verdict window, evidence-based change.
