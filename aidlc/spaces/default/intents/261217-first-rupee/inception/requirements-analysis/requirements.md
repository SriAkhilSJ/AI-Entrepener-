# Requirements — 261217-first-rupee

Upstream sources: `intent-statement.md`, `scope-document.md`, `business-overview.md`, `architecture.md`, `code-structure.md`, `team-practices.md`.

## Evidence classification

- **Verified findings:** owner-confirmed answers in `requirements-analysis-questions.md` (Q1–Q7); scope and fences from `intent-statement.md` / `scope-document.md`; code facts from the reverse-engineering code knowledge base (see `architecture.md`, `code-structure.md`).
- **Estimates:** the performance target in NFR3 is the owner-chosen measurable target, not yet measured.
- **Assumptions:** listed under Assumptions below.
- **Recommendations:** the requirement decomposition and the reuse mapping are the agent's proposal for this milestone.
- **Unknowns:** listed under Open questions below.

## Intent analysis

The owner wants the first real rupee earned by an AI founder running one Instagram business loop for one owner and one Instagram business, inside the existing fences (nothing public without owner approval; ₹500 lifetime and ₹10/day model caps; no paid ads, no paid services, no fabricated numbers or revenue). The loop must cover research with real sources → offer and price → content creation and self-evaluation → owner approval → publishing → measurement → one evidence-based change → playbook, and must sell a low-priced own PDF/template to a stranger who pays real money and receives it within 30 days of the first published post (with payment record, delivery confirmation and owner confirmation that the payer is a stranger and came through this Instagram loop). This is the first-revenue validation milestone of the longer-term AI Entrepreneur franchise vision.

Build on the newer project-scoped u1–u9 stack in the existing `ai-founder` repo and reuse existing capabilities; fix only the scan issues that block publish/tick/webhooks in this milestone; track the rest as tech debt (Q1, Q2, Q7). The owner already supplies the niche (Hindi/Hinglish Instagram selling for Indian content creators and aspiring founders) and starts with a new Instagram account; reading or learning from historical Instagram account content or proposing a niche from an existing account is out of scope for this milestone, while reading insights for posts published through this loop stays in scope.

## Functional requirements

### FR1 — Onboarding, connections and screen mapping

- FR1.1 The owner signs in to the single owner account and lands on the Queue (console); there is no sign-up path for other users. First-run owners see an ordered setup checklist card on the Queue empty state (details also on Dashboard/Settings).
- FR1.2 The owner connects an Instagram professional (Creator/Business) account through Instagram Login (`instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_insights`); the connection status is visible and can be reconnected. Reading insights for loop-published posts requires `instagram_business_manage_insights`; if it is not granted or unavailable, setup fails clearly showing the missing permission and metrics are never fabricated.
- FR1.3 The owner connects a model-provider API key and a Razorpay account; secrets are stored encrypted and never shown or logged; connection status is visible.
- FR1.4 Setup lists the ordered steps (1: Instagram professional account, 2: Meta app with Instagram Login + content publishing permission, 3: model-provider API key, 4: Razorpay merchant account + keys), each showing done/pending and where it is connected; no proposals appear in the Queue and no live publish/payment happens until setup, permissions/caps save and offer acceptance are complete.
- FR1.5 **Existing UI surface mapping:** Queue maps to the existing console approvals surface (`/console/approvals`, U8 ReviewDesk); Dashboard maps to `/console/projects/[id]` (portfolio/project console); Research & Offer maps to `/console/projects/[id]/brain` (U3 Brain views); Published & Metrics maps to `/console/projects/[id]/studio` (U4 content + U7 learning metrics, extended with the single suggestion slot and delivery/evidence states); Playbook maps to the existing `/console/projects/[id]/brain` learning/playbook view (read-only); the buyer product page maps to `/buy/[token]` (U6 commerce). The deliverable PDF/template upload and approval surface maps to the existing console project studio/file area (`/console/projects/[id]/studio`, extended with product-file versioning and owner approval where absent); the permission-mode settings surface maps to `/console/settings` or `/console/projects/[id]/settings` (u1 project settings, extended with the four permission-mode controls, recorded as a new component where absent). Reuse these existing screens/routes wherever possible; genuinely new components (first-run setup card, a **Request Draft control on the existing Queue screen** — no new screen — letting the owner request a draft using the approved niche, offer and strategy, with the generated draft entering the normal self-evaluation and owner-approval workflow, **Ask Every Time permission request cards on the existing Queue screen**, the single suggestion slot with Accept/Skip, delivery-pending/failed/evidence-confirmation states on Published & Metrics, product-file upload/approval state, permission-mode controls and the Queue Edit/Reject dialog states) are identified explicitly and must not duplicate legacy or console functionality.

### FR2 — Research, offer and deliverable file

- FR2.1 The system researches demand, competitors and gaps for the Hindi/Hinglish Instagram niche with real cited sources, dates and links; it never fabricates numbers or revenue.
- FR2.2 The system proposes an own digital product offer — a low-priced PDF guide or template in the ₹99–₹149 band — with price, buyer, reasoning and cited sources; the owner reviews and accepts the offer on Research & Offer. Accepting an offer is an internal decision only: the offer stays Unpublished and is not publicly visible. Public publication and checkout activation require the explicit owner action "Publish Offer & Activate Checkout", which requires individual owner approval regardless of permission mode, is available only when the offer details and the product file version (FR2.4) are approved, transitions the offer from Unpublished to Published and activates checkout. The owner can also take "Unpublish Offer & Disable Checkout", which immediately removes the pay CTA and blocks new purchases. Offer states are Published and Unpublished.
- FR2.3 The owner can ask for another offer proposal before accepting one; content proposals are only queued after an offer is accepted.
- FR2.4 **Deliverable product file and delivery:** the owner supplies or uploads the final PDF/template; the AI may help draft its content, but the owner must review and approve the final deliverable before sale. The approved file is stored privately with versioning. Checkout and delivery grants must reference that approved version. No approved file means no active checkout.

### FR3 — Content creation and self-evaluation

- FR3.1 The system drafts Instagram content proposals only — captions with static image posts, carousels and simple/silent reels (reels with audio/motion are out of version one) — each with preview and one-sentence AI reasoning. No reply proposals, comment replies, listing proposals, automated DMs or other public communication types are produced in version one.
- FR3.2 The system self-evaluates every draft before it enters the Queue (owner rules R1–R7 and quality checks; refused drafts do not enter the Queue).
- FR3.3 The owner can edit a proposal (caption text, media selection/order, price note); saving returns it to Pending, re-runs self-evaluation and requires fresh owner approval before anything is published. An Approved but not-yet-published proposal can also be edited: saving invalidates the previous approval immediately and triggers fresh self-evaluation; passing returns it to Pending for new owner approval, failing keeps it under Rejected with failed checks visible; the previous approval never carries over to edited content.
- FR3.4 The owner can reject a proposal with an optional reason; rejected items remain in the Rejected list and can be edited and resubmitted to Pending.

### FR4 — Owner approval queue and permissions

- FR4.1 Version one produces only Instagram content proposals — static image posts, carousels and simple/silent reels — and every such proposal is queued with preview and reasoning. No reply proposals, comment replies, listing proposals, automated DMs or other public communication types exist in version one. Nothing is published without the owner's per-item approval in the Queue.
- FR4.2 Approval is bound to the exact content version and hash (existing ReviewDesk/ApprovalGate single-use authorization); approve/reject/edit act per item; nothing is published from an edit without approval.
- FR4.3 **Permission semantics:** the four modes govern internal, non-public actions only — research, retrieving insights for loop-published posts, drafting, self-evaluation, analysis and playbook updates. **No Permission:** the action is blocked. **Ask Every Time:** explicit owner approval for each execution. Permission requests are shown as actionable cards in the existing Queue screen; the action remains paused until the owner approves or denies it; approval authorizes only that specific execution, denial cancels it, and unanswered requests expire after 24 hours. Record the requested action, scope, decision, timestamp and outcome. **Allow Once:** one specific execution, consumed once and expiring after 24 hours if unused. **Allow Automatically:** bounded internal actions only, until revoked or the 30-day window ends. The system records permission scope, owner decision, timestamp and expiry. No permission mode can bypass individual owner approval for public posts, public offers, checkout activation or other consequential external actions; no automated DMs, public posting or selling.
- FR4.4 The Queue is the landing screen after sign-in and shows pending proposals, filtering (Pending/Approved/Rejected), and the first-run setup card when applicable.

### FR5 — Publishing and measurement

- FR5.1 An approved item is published to Instagram through the Graph API with a professional account: media at a public URL, JPEG images, container published within 24 hours, daily limit read live via `content_publishing_limit`; failures show a plain-language reason and a retry path.
- FR5.2 The system records published posts and measures reach, saves, clicks and sales per post; missing metrics are shown as "not yet measured", never as 0; clicks are own `/go` click-outs only; a click is not money. **Per-post sales attribution:** Instagram captions do not provide clickable URLs; use one permanent Instagram bio link pointing to the `/go` landing page. Every published post gets a unique short referral code displayed in both its creative and its caption; the CTA instructs buyers to visit the bio link and enter that code. The code is carried through Razorpay checkout into the payment record; a sale is attributed only when a valid post code is recorded, otherwise it is marked unattributed. No DM automation or additional platforms. Reading insights for posts published through this loop is in scope; reading historical account content is out of scope.
- FR5.3 The scan-flagged middleware gap that blocks publish/tick/webhooks (`PUBLIC_API` not covering `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`) is fixed; other scan findings are tracked as tech debt.

### FR6 — Payment and delivery

- FR6.1 A public product page shows the offer, price (₹99–₹149 band), what the buyer gets and a Razorpay pay CTA only when the offer is Published (via the explicit owner "Publish Offer & Activate Checkout" action) and an approved product file version exists; an Unpublished offer or missing approved file version shows a single defined "coming soon" page with no pay CTA. Checkout is active only when the offer is Published and an approved product file version exists; "Unpublish Offer & Disable Checkout" immediately removes the CTA and blocks new purchases.
- FR6.2 Payment is confirmed by a signed raw-body Razorpay webhook and recorded as a payment record (amount, date, offer); pending/failed payments are never counted as sales; a refund or chargeback invalidates that transaction as success evidence.
- FR6.3 After payment succeeds the buyer sees an on-page download link for the approved PDF/template version with expiry and download limits (existing delivery grants, referencing the approved product version); delivery confirmation is recorded when the buyer opens/downloads the file; delivery-failed state gives the buyer a plain message + Retry and shows the owner a "Payment received - delivery failed" alert with [Retry delivery] on Published & Metrics; delivery pending is shown as pending, not recorded.
- FR6.4 **Success confirmation deadline and evidence:** successful payment and confirmed delivery must both occur within the 30-day experiment window (30 days from the first published post). The owner's confirmation that the payer was a stranger and the purchase originated through this Instagram loop must also be recorded within that same window on Published & Metrics (checkboxes + confirm action; a negative confirmation records the reason: known payer, or purchase not originating from this Instagram loop). At the deadline, missing or incomplete evidence results in no verified success, and late positive confirmation cannot retroactively convert the verdict into success; the buyer's outstanding delivery obligation must still be fulfilled. Refunds and chargebacks invalidate the transaction as success evidence; a pending or failed delivery does not count; payment without delivery remains Evidence Pending, not success. The evidence record shows the three-part evidence (payment record, delivery confirmation, owner confirmation) and its timing.

### FR7 — Evidence-based change and playbook

- FR7.1 **Suggested-change lifecycle:** the system generates a suggestion when measured performance identifies an actionable improvement; there is exactly one active suggestion slot on Published & Metrics. At most one suggestion change is raised before the 30-day verdict; after that single suggestion is Accepted or Skipped, the slot remains permanently closed for the remainder of the 30-day experiment and cannot generate another change (it is only reused to display the final 30-day verdict). **Accept** records the decision and applies the proposed internal change for subsequent draft proposals — bounded to internal content strategy, campaign briefs, drafting prompts and content cadence within the approved limit of three posts per rolling seven days; it must never change the owner-provided niche, offer, price, approved product file, permissions, spending caps, connected account, platform scope or public content, and public actions always require separate owner approval (neither Accept nor Skip authorizes public activity); **Skip** records the decision without applying it and changes nothing. The Playbook is the read-only record of each decision with its evidence.
- FR7.2 **30-day verdict:** at the 30-day deadline the system produces the final verdict using the same single suggestion slot (replacing whatever it showed; never a second suggestion). This covers no sale and a payment whose evidence is incomplete (pending delivery, missing owner confirmation, or outside 30 days) — incomplete evidence is recorded as Evidence Pending / no verified first-rupee success, not as success, and late confirmation cannot turn it into success (FR6.4). **Accept** records a next-cycle plan but does not automatically restart the experiment or publish anything; **Skip** records the decision without applying it. Neither action authorizes public activity; a new cycle requires owner authorization.
- FR7.3 The Playbook records what was learned, decisions with their evidence, the payment/delivery/owner-confirmation evidence and the next experiment; it persists across loop iterations and is not exported in version one.

### FR8 — Cost guardrails and caps

- FR8.1 Model spend is metered and enforced against the ₹10/day cap (loop paused until tomorrow; resets at midnight Asia/Kolkata (IST), with the spending day computed using the IST calendar date regardless of server timezone) and the ₹500 lifetime cap (loop stops; never resets and cannot be raised); the Dashboard is the single host of the cap banner; no paid ads, no paid services, no recurring fees.
- FR8.2 The existing ledger (reserve/settle/release) enforces both caps before any provider call; caps progress is visible on the Dashboard (spend unknown shown as "unknown", never as ₹0).

### FR9 — Daily operating cycle

- FR9.1 The scheduler runs once daily at 09:00 IST; owner-requested drafting is also allowed via the Request Draft control on the existing Queue screen (using the approved niche, offer and strategy; generated drafts enter the normal self-evaluation and owner-approval workflow), subject to the same limits.
- FR9.2 Each run checks integrations, permissions, model spend limits and pending work; collects available Instagram insights for posts published through this loop; updates performance records and evaluates whether an actionable improvement exists; drafts content proposals only as needed to maintain the target of approximately three posts per week, never exceeding three new post proposals in a rolling seven-day period; checks the 30-day deadline and generates the verdict when due.
- FR9.3 All scheduled actions respect permissions, the ₹10/day and ₹500 lifetime caps and owner approval requirements; a scheduler run never publishes content or activates an offer automatically.

## Non-functional requirements

- NFR1 Security, privacy and data retention: owner session and same-origin checks on every write; secrets encrypted and never logged. Concrete V1 data inventory and retention matrix: **Owner** — authentication ID, email if required, Instagram business ID, encrypted access token, settings, approval/audit records; **Buyer** — payment/order reference, amount, currency, status, timestamps, product version, delivery-grant ID, download timestamps/count. Do not store card or bank details or unnecessary buyer contact information. Delete Instagram tokens immediately on disconnection/revocation. Retain operational buyer delivery data for 90 days after transaction completion, then delete or anonymize it; separate legally required accounting records and retain only for the applicable statutory period, verified before go-live. V1 access and erasure requests are handled manually by the owner through a documented process with identity verification and deletion of data not legally required to be retained; formal DPDP rights workflows are scheduled for the applicable statutory implementation deadline.
- NFR2 Reliability: publish and payment webhook handling is idempotent with reconciliation for uncertain outcomes (never a blind retry); fail closed (unreadable pause means paused; rule error means refused; ledger caps hold on ambiguity); money uses integer paise.
- NFR3 Performance: Queue becomes interactive within 3 seconds at p95 over 30 warm-server navigation measurements under a single-owner test load. Render free-tier cold starts are excluded from this target, reported separately, and must show a loading/retry state without duplicate submissions. No uptime SLA is introduced.
- NFR4 Testability: tests never call live external services (stub seams for model, Instagram, payment); existing tests stay green; 80% coverage floor (Vitest lines/statements/functions 80, branches 75); CI gate `npm run ci` passes.
- NFR5 Auditability and transparency: every owner action and decision is recorded with evidence; the owner can see why the AI proposed each item; no fabricated numbers or revenue.
- NFR6 Accessibility and responsiveness: WCAG 2.1 AA baseline (keyboard operable, visible focus, labels, 4.5:1 contrast, 44x44 touch targets, status not by colour alone, plain-language errors), responsive web desktop-first with mobile quick approvals; no formal audit in version one.
- NFR7 Security review: a documented internal security review is completed before go-live; no paid external audit or service.

## Constraints

- Budget and hosting: ₹100–500 one-time tooling budget, ₹500 lifetime and ₹10/day model caps; free hosting with Render free web service as production and Vercel Hobby for previews only; no paid services or recurring fees; no USD recurring SaaS.
- Product boundaries: one owner account and one Instagram business; no multi-user/multi-project; organic Instagram only (no paid ads); no DM automation or automatic replies; no other social platforms; no app-store build; no reels with audio/motion in version one.
- Platform: Instagram Graph API requires a professional account and approved publishing route (media at public URL, JPEG, 24h container expiry, publishing limit read live); Razorpay charges 2% + GST per successful domestic transaction.
- Regulatory: India DPDP Act 2023 and DPDP Rules 2025 (main obligations from 13 May 2027); NFR1 sets the V1 data inventory and retention rules, with formal DPDP rights workflows scheduled for the statutory deadline.
- Technical: work on the newer project-scoped u1–u9 stack in the existing `ai-founder` repo (Next.js 15, React 19, TypeScript, Drizzle ORM, Postgres/PGlite, Vitest/Playwright); reuse existing modules and screens per FR1.5; keep legacy screens working; follow team practices (`team-practices.md`).
- Data: no fabricated numbers or revenue; a click is not money; a sale counts only with payment, delivery (and for the milestone evidence, owner stranger/loop confirmation).

## Assumptions

- The owner obtains the Instagram professional account + Meta app, model-provider API key and Razorpay merchant account before go-live; until then build and test against stub seams (from `intent-statement.md` Q9, `raid-log.md` D-01–D-03).
- Model API usage stays within ₹10/day and ₹500 lifetime caps (to be validated with stubbed cost meter).
- Free-tier hosting (Render free production, Vercel previews) is sufficient for the 30-day loop.
- Buyers will pay via Razorpay checkout for a ₹99–₹149 Hinglish PDF/template (observed listed prices, not yet tested).
- The owner's two weekly approval batches (~3 posts a week) cover the content cadence.
- The owner supplies/uploads and approves the final PDF/template deliverable (FR2.4).

## Out of scope

- Multi-user, multi-project or extra user accounts; building beyond one user until version one has earned money.
- Paid advertising; DM automation or automatic replies; other social platforms; app-store build.
- Reels with audio/motion; multiple offers; deeper analytics; playbook export in version one.
- Reading or learning from historical Instagram account content, and proposing a niche from an existing account — the owner supplies the niche and starts with a new account; reading insights for posts published through this loop remains in scope (FR5.2).
- Paid services, paid hosting or recurring fees; USD recurring SaaS.
- Fabricated numbers or revenue; any public action without owner approval.

## Open questions

- Exact Meta app-review steps and the live publishing limit for the owner's account (read `content_publishing_limit` at build time).
- Model cost and content quality per post inside the caps.
- Razorpay onboarding duration for the owner; exact sign-in method and final copy for the UI.
- Legal retention periods for accounting records, to be verified before go-live (NFR1).
- How the existing legacy and newer generation overlap is retired later (tracked as tech debt; not part of this milestone beyond fixing publish/tick/webhook blockers).
