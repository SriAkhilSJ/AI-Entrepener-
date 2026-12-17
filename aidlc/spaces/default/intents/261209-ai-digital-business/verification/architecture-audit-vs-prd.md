# Architecture Audit — the present system against the "AI Entrepreneur" PRD

**Audited:** 2026-12-12. **Auditor:** AI-DLC (Product + Architect lens).
**Question the owner asked:** *"audit the present architecture because the plan you are not trying to understand is like this [PRD]."*

This audit does not assume. Every claim about the present system is checked against the code in this repository; every claim about the PRD quotes its section number.

## Sources

- [prd] Pasted PRD, *"AI Entrepreneur — Autonomous Multi-Project Business Operating System"*, sections 1–20.
- [code] `src/db/schema.ts`, `src/app/**`, `src/foundation/**`, `package.json`, `tests/**`.
- [design] `aidlc/spaces/default/intents/261209-ai-digital-business/inception/domain-design/components.md`.
- [memory:M1] NEVER let the AI post, reply, list or sell anything without an approval.
- [memory:M2] NEVER add paid services, paid hosting or recurring fees to version one.
- [memory:M3] NEVER build beyond one user until version one has earned money.

## 1. What actually exists today (verified in code)

| Fact | Evidence |
|---|---|
| One deployable: Next.js 15, React 19, TypeScript, Drizzle ORM | `package.json` |
| Twelve internal components | `inception/domain-design/components.md`; mirrored by `src/foundation/{auth,chronicle,clock,face,facts,mind,queue,rules,shop,voice,workspace}` |
| **34 database tables**, append-only except 4 mutable ones | `src/db/schema.ts` — the `schema` object at line 876 lists 34 |
| **One workspace row**, `workspace_id = 'primary'` | `schema.ts:143–157` |
| **One Instagram account** row per platform | `schema.ts:405–432` (`uniqueIndex(platform, account_ref)`, comment: "version one has exactly one") |
| Model: OpenAI-compatible provider (`velona.in`, `z-ai/glm-5.3-flash`) | `src/foundation/mind/model/client.ts` |
| Instagram Graph `v21.0` publishing, comments, insights | `src/foundation/voice/platform/client.ts` |
| Razorpay payment + refund webhooks | `src/app/api/webhook/{payment,refund}`, `src/foundation/shop/**` |
| Approval queue with 11 states, decisions, attempts | `schema.ts:31–59`, `160–222` |
| Guardrails at three moments (draft, product, publish) | `schema.ts:67`, `225–236` |
| Weekly analysis, playbook, plan change, stop-loss counter | `schema.ts:487–612` |
| Affiliate link token + click-out already exist | `schema.ts:763–805` (`link_token_kind = ['buy','affiliate']`, `click_out`) |
| Tests: Vitest + Playwright, `npm run ci` | `package.json:9–24` |

**Bottom line of section 1:** there is a real, tested, working **single-project** business operator — not a prototype. But it is one business, one Instagram account, one owner, one workspace.

## 2. PRD conformance matrix

Status key: **Present** = built and working; **Partial** = some of it exists; **Missing** = absent; **Conflicts** = the PRD asks for something the owner's own rules forbid in v1.

| PRD § | PRD asks | Status | Evidence / gap |
|---|---|---|---|
| §1 | AI entrepreneur, Instagram only, affiliate, DM automation, research, strategy, measurement, learning | **Partial** | Instagram yes; affiliate link tokens yes; research/strategy/DM missing |
| §2 | Main app + **multiple independent projects**, each with own context, strategy, Instagram, memory, campaigns, customers, financials | **Missing** | No `project` table; one `workspace_settings` row; one `account_link` |
| §3 | Start / Pause / Resume with 9 execution states | **Partial** | `workspace_settings.paused` boolean only; not 9 states |
| §4 | Always-ready Business Brain with memory, objectives, strategy, campaigns | **Partial** | `FounderMind` run + `playbook_entry`; no conversational brain, no per-project memory |
| §5 | Event-driven agents, queues, webhooks, scheduling | **Partial** | `schedule`, `heartbeat`, `/api/tick`; no task queue, no agent selection |
| §6 | **10 specialised agents** under one brain | **Missing** | One monolithic run; no agent roster or orchestration |
| §6.1 | Market researcher: demand, competitors, gaps | **Missing** | `FounderMind` picks an angle from own facts only |
| §6.3 | Affiliate intelligence: discover programs, compare commissions | **Missing** | Link token exists; discovery does not |
| §7 | 12-step lifecycle (discover→optimise) with persistent stage | **Partial** | Run/analysis/plan-change loop; no 12-stage state |
| §8 | Instagram OAuth, publish, insights, comments, **messaging, DM automation, webhooks** | **Partial** | Publishing/comments/insights yes; messaging/DM webhooks no |
| §9 | Monetisation: affiliate + **DM automation marketing** | **Partial** | Own-product + affiliate click-outs yes; DM selling absent |
| §10 | Content Studio: reels, **video generation**, images, carousels, stories | **Partial** | Caption text + image brief; no renderer, no video, no carousel model, no stories |
| §11 | Per-project persistent memory; decision record with hypothesis→result | **Partial** | `playbook_entry`, `weekly_analysis`, `plan_change`; single project |
| §12 | Revenue, expenses, ROI, attribution, profit | **Partial** | Sales/refunds/click-outs yes; no expense ledger, no ROI |
| §13 | Main nav + **project nav** (14 screens) | **Partial** | Dashboard/sales/queue/connection/weekly/settings; no project switcher |
| §14 | Advisory / Assisted / **Autonomous** modes + approvals | **Partial** | Assisted only (every item approved); no mode switch |
| §15 | React/TS + Python/FastAPI + Postgres + LangGraph + Redis + S3 | **Conflicts** | Present stack is TS/Drizzle; PRD says "do not rewrite working infrastructure" and "suggested if starting from scratch" — but Redis/S3 conflict with M2 |
| §16 | Security, encrypted credentials, isolation, audit | **Present (single-tenant)** | argon2id, encrypted token, rate limit, append-only chronicle; isolation is trivial because there is one tenant |
| §17 | 10 development phases | **n/a** | This is a plan, not a capability |
| §18 | Engineering rules | **Followed** | Real APIs, tests, no mock revenue |
| §19 | 24-item end-to-end acceptance test | **13 of 24 pass or partly pass** | See §5 below |
| §20 | The platform is an AI entrepreneur; projects are businesses | **Missing** | The present app is one business |

## 3. The structural gap: there is no tenancy

The PRD's load-bearing idea is **a project = a business**, with independent context, Instagram account, memory, campaigns, customers and financials (§2). The present schema cannot represent that:

- `workspace_settings` is a **single row** (`'primary'`).
- `account_link` is unique on `(platform, account_ref)` and the code says *"version one has exactly one."*
- **No table carries a `project_id`.** Not `queue_item`, `run`, `playbook_entry`, `sale`, `link_token`, `finding`, `activity_entry` — none of the 34.

So adding a second project is not a feature. It is a **schema and repository refactor**: add `project`, add `project_id` to roughly every table, scope every query, scope credentials, scope memory retrieval, scope background jobs, and prove isolation with tests. Done badly, one project's Instagram token or customer can leak into another's (§16 says enforce isolation in queries, endpoints, agents, memory, jobs, credentials, storage).

**This is the single most important finding of the audit.** Everything else in §2 of the PRD depends on it.

## 4. Capability gaps, in the PRD's own terms

1. **The 10 agents do not exist as agents.** There is one `FounderMind` run that drafts posts, replies, listings and links. Splitting it into Market Researcher, Strategist, Affiliate Intelligence, Content Strategist, Creative Director, Content Producer, Growth Marketer, DM Sales, Financial Analyst and Learning Agent is real design and real code, and each agent needs its own inputs, tools, memory and failure modes.
2. **No market research or competitor analysis.** §6.1 and §19 items 5–8 cannot pass. The present system only reads its own comments, reach and sales.
3. **No DM automation.** §6.8, §8, §9. This is not a small gap: it needs `instagram_manage_messages` permission, webhook subscription, the 24-hour messaging window, Meta policy compliance, and an account-ban risk the owner's rules do not currently cover.
4. **No content studio.** §10 asks for reels, video, images, carousels, stories. Present: caption text and an `image_ref` brief. The model provider has **no video model**; video must be rendered by our own program (frames + timed text + audio), which is build work, not an API call.
5. **No financial intelligence beyond sales.** §12 asks for expenses, ROI, campaign attribution, net profit. Present: sales, refunds, click-outs. No expense ledger, no ROI calculation.
6. **No autonomy modes.** §14 wants Advisory / Assisted / Autonomous. Present: Assisted only. And the owner's M1 rule means "Autonomous" can never mean unapproved public action.
7. **No Business Brain conversation.** §4 and §13 want a chat surface where the owner asks "our campaign isn't selling" and the AI investigates. Present: a dashboard and a queue, no conversational reasoning over the business.

## 5. The 24-item acceptance test (§19), scored against the code

| # | Item | Status |
|---|---|---|
| 1 | user creates an account | **Partial** — seed/install account only; no self-signup |
| 2 | user creates multiple projects | **Missing** |
| 3 | user chooses a niche | **Present** — `workspace_settings.niche` |
| 4 | AI initialises the Business Brain | **Partial** — no brain object |
| 5 | AI researches the market | **Missing** |
| 6 | AI identifies customer segments | **Missing** |
| 7 | AI analyses competitors | **Missing** |
| 8 | AI evaluates monetisation | **Partial** — listing/link drafts |
| 9 | AI creates a business strategy | **Partial** — weekly plan change |
| 10 | AI discovers affiliate products | **Missing** |
| 11 | AI develops a content strategy | **Partial** — playbook |
| 12 | AI creates reels, posts, images, captions | **Partial** — captions/posts only |
| 13 | user connects an Instagram professional account | **Present** |
| 14 | AI prepares DM automation | **Missing** |
| 15 | user approves required actions | **Present** |
| 16 | AI publishes and executes | **Present** |
| 17 | AI tracks real performance data | **Present** — reach/clicks |
| 18 | AI analyses conversions and revenue | **Partial** — sales/refunds |
| 19 | AI learns from campaign outcomes | **Partial** — playbook/analysis |
| 20 | AI improves next decisions | **Partial** — plan change |
| 21 | user pauses and resumes | **Present** — `paused` flag |
| 22 | project memory remains intact | **Present** — append-only |
| 23 | multiple projects operate independently | **Missing** |
| 24 | global dashboard aggregates | **Missing** |

**Score: 5 present, 8 partial, 11 missing.** Roughly one third of the PRD's acceptance test passes.

## 6. Where the PRD fights the owner's own rules

These are not my opinions; they are the affirmed rules in `aidlc/spaces/default/memory/project.md`.

| PRD ask | Rule it collides with | Consequence |
|---|---|---|
| Redis, S3, a separate Python/FastAPI service, LangGraph runtime | M2: no paid services, no recurring fees | Free tiers only, or don't build it |
| A multi-tenant dashboard with many users | M3: no more than one user until v1 earns | Premature; violates the rule |
| Autonomous posting | M1: nothing public without approval | "Autonomous" must stay gated for public actions |
| Video generation | budget ₹100–500 one-time | Must render in-house, not pay a video API |
| Paid market-research APIs | M2 | Research must come from free sources + the model, with sources recorded |

The PRD is internally consistent about approval (§14 requires approval for spending, sensitive interactions, irreversible actions), so it can be built without breaking M1. But **M2 and M3 mean the multi-service, multi-tenant shape cannot be built as written in v1.**

## 7. Architectural risks if the PRD is pursued as written

1. **Tenancy leakage.** 34 tables with no `project_id`; every missing filter is a cross-business data leak (§16).
2. **Free-host limits.** One free instance, PGlite single-writer locally, no Redis, no S3, sleep-on-idle. Background jobs, queues and multi-project workloads will not fit without paid infrastructure — which M2 forbids.
3. **DM automation ban risk.** Meta's messaging permissions, the 24-hour window, and automated-DM detection are the fastest way to lose the Instagram account.
4. **Video pipeline cost.** Rendering reels in-process (ffmpeg + frames + audio) is CPU-heavy; free hosts throttle it.
5. **Agent sprawl.** Ten agents with no orchestration contract is ten ways to fail silently and ten sources of fabricated data (§18 rules 4–8).
6. **No own login.** Even §19 item 1 fails: there is no signup flow, only a seeded account.

### Production blockers found by the deep code scan

These are not PRD gaps; they are defects in the present build that will bite before any new feature does.

1. **No production login can be created.** The only writer of the `account` table is `seed()`, and `seed()` refuses `NODE_ENV=production`; `OWNER_EMAIL` is declared but never read. A production deploy cannot create the owner's account. This is a release blocker for §19 item 1.
2. **Owner decisions are not transactional.** `approve`, `edit`, `reject`, `reapprove` and `resolveUnknown` write a `decision` row and then `UPDATE` the item separately, although the module's header claims one transaction. A crash between the two can desynchronise the approval rule the product rests on.
3. **`visit_fact` has no production writer.** `publishVisitFact` is called only by tests, so the funnel's "visits" and "sales per visit" gates are degenerate in production.
4. **The `schedules` table is dead.** Scheduled behaviour runs from the clock's own rows, not from `schedule`; the table adds confusion and no function.
5. **Process-wide singletons and one global tick.** A module registry, a `globalThis` DB holder, seven `set*Factory` seams and one `TICK_SECRET` assume a single process doing all the work. That assumption breaks the moment multi-project or a second worker exists.
6. **Business rules and locale are global constants.** R1–R7, the price ladder (declared twice), the 3/5/1 limits, the 10-item ceiling, the 48-hour expiry, the four-week stop-loss, the ₹500 cap, IST in six modules and Razorpay as the only rail are all hard-coded. A second project cannot have its own niche, price ladder or timezone.

Smaller debt with evidence: rate limiting is a read-then-write over a client-supplied IP header; `/setup` still says "NOT CONNECTED" and "arrives with the next unit"; money and usage are folded whole-table; `@noble/hashes` and nine `.env.example` variables are unused; `npm run test:e2e` omits `first-paint.spec.ts`.

## 8. Verdict

**The present architecture is a strong single-project MVP core — and roughly 25–30% of the PRD's product surface.** It does the hard, unglamorous parts well: the approval fence, the append-only record, idempotent publishing, confirmed-payment-only revenue, encrypted credentials, and a tested money path.

**The PRD is a different product**: a multi-tenant, ten-agent, content-studio and DM-automation platform. It is not an extension of this app; it is a re-platform. Solo, at this quality bar, that is a 6–12 month build, and several of its choices (Redis, S3, a second backend service, multi-user) directly contradict the owner's affirmed rules for version one.

That does not make the PRD wrong. It makes it **the destination, not the next step**.

## 9. What I recommend, in order

1. **Earn first, in the app that exists.** Finish the single-project earning path: affiliate link at draft time, price on the approval card, one real sale. This is days, not months, and it settles whether the whole thesis works.
2. **Make tenancy a seam now, not later.** Add a `project` table and a `project_id` on every table behind a single default project, so the schema can grow into §2 without a rewrite. Do this only after step 1 shows a rupee.
3. **Split the single run into three agents, not ten** — Researcher, Strategist, Producer — each with a typed contract and its own evidence. Add the other seven only when their absence blocks a sale.
4. **Build the content studio in the order that earns:** caption → carousel image → rendered reel. No AI video; render from frames.
5. **Add DM automation last.** It is the highest ban risk and needs a written recovery runbook before it is switched on.
6. **Do not adopt Python/FastAPI/Redis/S3/LangGraph today.** They add operating surface, not customers, and they break M2. The PRD itself says "do not rewrite working infrastructure unnecessarily" (§15).

## 10. Open decisions for the owner

1. Is the PRD the **destination** (build toward it over months) or the **next sprint** (build it now)? The answer changes the plan, not the audit.
2. Does M3 ("one user until v1 earns") permit **multiple projects for the same single owner**? If yes, tenancy can start; if no, it cannot.
3. Which comes first: the **affiliate rupee** in the current app, or the **multi-project refactor**? My recommendation is the rupee.
