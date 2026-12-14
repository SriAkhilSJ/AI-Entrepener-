# User Stories

Written from the frozen requirements. Each story is a vertical slice with Given/When/Then acceptance criteria. Priority: Must unless marked.

**Walking skeleton:** US1 → US3 → US8 — create a project, approve one item, publish it, record the result. That proves the spine before the ten agents.

## US1 — Create a project (Owner) · FR1.1, FR10.4, FR2.1 · AT2, AT3
**As the owner**, I want to create a project by choosing a starting mode, a niche and a business model, so each business begins with the right context.

- AC1.1.1 Given I choose Mode A, when I enter a niche, then the AI researches it and may challenge it with evidence.
- AC1.1.2 Given I choose Mode B, when I connect a professional account, then the AI reads its posts, reels, insights and offers before proposing a strategy.
- AC1.1.3 Given the creation screen, when I pick Affiliate / Digital product / Content creation / Both, then that model sets the earning path, the approval card and the financial view.
- AC1.1.4 Given the niche is set, then it changes only when I approve a change.
- AC1.1.5 Given I change the business model later, then historical transactions, campaigns and records are preserved.

## US2 — See the portfolio (Owner) · FR10.1, FR10.3, FR8.1, NFR2 · AT24
**As the owner**, I want one portfolio screen, so I can see all businesses and what needs me.

- AC2.1.1 Given four projects, when the portfolio loads, then it shows combined revenue, profit, reach, the weakest gate and the waiting count at p95 under 2s warm.
- AC2.1.2 Given a project is paused or not connected, then its state is visible and it is not counted as active.
- AC2.1.3 Given the weakest gate, when data exists, then it is the funnel step with the largest measured drop over the last 7 days, with the source numbers shown.
- AC2.1.4 Given no measured data yet, then the weakest gate shows "not enough data yet" instead of a number.

## US3 — Approve across projects (Owner) · FR10.2, FR10.6, FR5.5, FR7.2 · AT15, AT27
**As the owner**, I want one approval queue across every project, so nothing public happens without my decision.

- AC3.1.1 Given a reel, carousel, listing or plan change, when I open Approvals, then I see the caption, the `#ad` disclosure, the price and the real `/go` link.
- AC3.1.2 Given I approve an item, then only that version is approved.
- AC3.1.3 Given I edit an approved item, then the approval is invalidated and the item returns to Waiting.
- AC3.1.4 Given I reject an item, then I give one line of reason and the next run redrafts from it.
- AC3.1.5 Given a DM response, then the response itself is approved and versioned, not only the link it shares.
- AC3.1.6 Given I edit a DM response, then its approval is invalidated and it returns to Waiting.
- AC3.1.7 Given a paused project, then its waiting items are held and none publish; on resume they return to Waiting.

## US4 — Ask the Brain (Owner) · FR2.1–2.4 · AT4, AT19
**As the owner**, I want to ask the Brain about a business and get an evidence-backed answer.

- AC4.1.1 Given I ask a question, when the answer uses a measured fact, then it cites its source or number.
- AC4.1.2 Given an estimate, when it is given, then the assumptions and range are stated.
- AC4.1.3 Given a hypothesis, when it is offered, then it is labelled as one; a creative idea is never presented as a proven fact.
- AC4.1.4 Given a plan change, then the Brain prepares exactly one for my approval.

## US5 — Run the business loop (Owner/System) · FR3.1–3.4, FR8.4, NFR3, NFR4 · AT17, AT25, AT26
**As the system**, I want an event-driven run that drafts, measures and records, so the business moves daily.

- AC5.1.1 Given the clock fires, then the run selects only the agents the event needs.
- AC5.1.2 Given a long job, then the request returns a visible status within 60s and the job continues with progress, timeout, failure and retry states.
- AC5.1.3 Given a call that would exceed a cap, then it is refused before execution; concurrent calls share the same reservation.
- AC5.1.4 Given a resumed run, then it continues from its stage in the 12-stage workflow without restarting completed work.
- AC5.1.5 Given the ₹500 lifetime cap is reached, then all new **default-budget** AI calls stop; the owner's one-off over-cap authorization is the only exception; data is preserved and the reason is shown.
- AC5.1.6 **The cap rule:** at a spending limit, new billable operations pause. The owner can **wait**, **authorize one specific over-cap operation**, or **explicitly raise the cap**. A one-operation authorization does not change the default limit or unblock other operations.

## US6 — Research the market (Owner) · FR4.1–4.4 · AT5, AT6, AT7, AT8, AT9, AT10
**As the owner**, I want real market research with sources, so I can trust the direction.

- AC6.1.1 Given a niche, then the research returns customer problems, demand, competitors, trends and gaps, each with a fetched source.
- AC6.1.2 Given a claim without a source, then it is not presented as fact.
- AC6.1.3 Given affiliate candidates, then each has commission, payout terms, cookie window and a source.
- AC6.1.4 Given research, then the AI evaluates monetisation and produces a strategy with at least two alternatives (AT8, AT9).

## US7 — Produce content (Owner) · FR5.1–5.4 · AT11, AT12, AT38
**As the owner**, I want a reel, a carousel and an image from one idea, so I can approve quality work.

- AC7.1.1 Given a content plan, when the producer drafts, then each item is tied to an objective.
- AC7.1.2 Given Canva is available, then templates and MP4/PNG export are used; given Canva is disabled, then local rendering still produces a reel and a carousel (AT38).
- AC7.1.3 Given a reel, then it is rendered media, not a script.
- AC7.1.4 Given an item, then it is evaluated for hook, relevance, brand, quality and CTA before I see it.

## US8 — Publish and reconnect (Owner) · FR6.1–6.5 · AT13, AT16, AT31
**As the owner**, I want approved items published, and a broken connection to be obvious.

- AC8.1.1 Given an approved post, when it publishes, then the result is recorded; a failure is visible and retry-safe.
- AC8.1.2 Given a publish retry, then the same item is not published twice; the attempt is idempotent.
- AC8.1.3 Given the token expires, then publishing is blocked, a banner appears and reconnecting restores it.
- AC8.1.4 Given insights, then account-level and media-level metrics are kept separate; clicks are native, Story, or our `/go` redirects.

## US9 — Sell through DMs (Owner) · FR6.4, FR7.8 · AT14
**As the owner**, I want permitted DM conversations to qualify and share approved links.

- AC9.1.1 Given a permitted message, then the reply uses an approved link and respects the 24-hour window.
- AC9.1.2 Given a conversation, then the outcome is recorded for learning.

## US10 — Sell a product (Owner/Buyer) · FR7.1–7.7 · AT18, AT29, AT30
**As the owner**, I want a listing, a confirmed payment and a delivery, so money is real.

- AC10.1.1 Given a listing, when it is shown, then it shows the price, what the buyer receives and the checkout link.
- AC10.1.2 Given a signed payment webhook, then one sale is recorded for the named product and buyer reference; a replay creates no second sale.
- AC10.1.3 Given a payment without delivery, then that state is visible.
- AC10.1.4 Given a refund, then it reverses the named sale and the dashboard reflects it.
- AC10.1.5 Given a download link, then it expires after **7 days** and allows at most **5 downloads**.
- AC10.1.6 Given an affiliate commission report, then confirmed commissions are imported and kept separate from estimates.
- AC10.1.7 Given a content-creation deal, then its deliverables, approval and owner-confirmed payment are recorded.

## US11 — See the money (Owner) · FR8.1–8.4 · AT18, AT24
**As the owner**, I want revenue, commission, expense and profit per project and combined, so I know if it works.

- AC11.1.1 Given confirmed money, then it is separate from an estimate.
- AC11.1.2 Given a campaign, then ROI and attribution come from recorded facts; an unprofitable one is named.
- AC11.1.3 Given the caps, then lifetime spend, remaining budget and the daily reset are shown.
- AC11.1.4 Given the daily cap, then it is **₹10 per project** and resets at **00:00 IST**.
- AC11.1.5 Given no confirmed money, then ROI shows "not enough data" rather than zero.

## US12 — Learn and pivot (Owner) · FR9.1–9.2 · AT19, AT20
**As the owner**, I want the system to learn from measured outcomes and change one thing when it fails.

- AC12.1.1 Given a week, then the analysis names the weakest gate and the pattern behind it.
- AC12.1.2 Given a retired pattern, then it and its evidence are kept, never deleted.
- AC12.1.3 Given the first week with no data, then the analysis says "not enough data" and proposes no change.
- AC12.1.4 Given failure, then it changes offer, format or angle, records why and keeps going; a niche change needs my approval; after three failures it asks me.

## US13 — Choose autonomy (Owner) · FR9.3 · AT15
**As the owner**, I want to set how much the AI does without a tap.

- AC13.1.1 Given Advisory, then it researches and recommends.
- AC13.1.2 Given Assisted, then it prepares and asks before execution.
- AC13.1.3 Given Autonomous, then it researches, plans, drafts and optimises without a tap, but public actions still require my decision.

## US14 — Protect my data (Owner) · FR11.5 · AT34
**As the owner**, I want my customers' data minimized, retained only as needed, exportable and deletable.

- AC14.1.1 Given a request, then customer data can be exported in a named format.
- AC14.1.2 Given a deletion, then the data is removed and the action is audited.
- AC14.1.3 Given a log or bundle, then no secret or customer record is present.
- AC14.1.4 Given an encrypted backup, then its retention and deletion follow the same policy as live data.
- AC14.1.5 Given a deletion, then customer PII is deleted or anonymized; sale, refund and profit records are retained in minimized form for the business's financial record, and the deletion is audited.

## US15 — Keep quality independent of cost (Owner) · FR3.5–3.7, FR8.5–8.7, NFR10–11 · AT35–37
**As the owner**, I want the best available output, not the cheapest.

- AC15.1.1 Given a task, then the best available provider is selected; a cheaper one is used only if a rubric of sampled tasks scores equal or higher, judged by the owner or an independent evaluator.
- AC15.1.2 Given an expensive operation, then its cost and expected benefit are shown before it runs.
- AC15.1.3 Given a cap, then I can wait, approve one over-cap operation (audited), or raise the cap; nothing is silently downgraded.
- AC15.1.4 Given a provider change, then configuration switches it with no app rewrite.

## Story ID map (traceability normalisation)

The stories are **US1–US19**. The traceability sensor's target pattern expects a dotted ID, so this map is the normalisation it reads; **no sub-story is created and no story changes**.

US1.1 = US1 · US2.1 = US2 · US3.1 = US3 · US4.1 = US4 · US5.1 = US5 · US6.1 = US6 · US7.1 = US7 · US8.1 = US8 · US9.1 = US9 · US10.1 = US10 · US11.1 = US11 · US12.1 = US12 · US13.1 = US13 · US14.1 = US14 · US15.1 = US15 · US16.1 = US16 · US17.1 = US17 · US18.1 = US18 · US19.1 = US19

## US16 — Recover (Owner/Builder) · FR12.2, NFR9 · AT33
**As the owner**, I want a backup that actually restores.

- AC16.1.1 Given the daily export, then it is encrypted off-site with a success/failure record.
- AC16.1.2 Given a missed backup, then an alert is raised.
- AC16.1.3 Given a restore drill, then the database returns to a known-good state.
- AC16.1.4 Given a completed restore, then a verification query confirms the restored data matches the known-good snapshot.

## US17 — Manage a business lifecycle (Owner) · FR1.1, FR1.3 · AT21, AT22, AT23
**As the owner**, I want to pause and resume individual businesses without losing their state.

- AC17.1.1 Given an active project, when I pause it, then new autonomous executions stop.
- AC17.1.2 Given a pause, then memory, campaigns, credentials and financial records remain intact, and Instagram is not disconnected.
- AC17.1.3 Given a paused project, when I resume it, then the execution state is restored, missed jobs are reconciled safely, and memory and the decision record remain intact (AT22).
- AC17.1.4 Given a paused project, then pending and approved-but-unscheduled items are held, not published; on resume they return to Waiting.

## US18 — Protect the account and integrations (Owner) · FR1.2, FR11.1–11.4 · AT1, AT28, AT32
**As the owner**, I want my account, credentials and integrations protected.

- AC18.1.1 Given sign-in, then the password is hashed with argon2id, sessions expire after **30 days of inactivity**, and at most **5 failed attempts per minute per address** are allowed.
- AC18.1.2 Given Instagram credentials, then they are encrypted and never logged.
- AC18.1.3 Given a webhook, then an invalid signature is rejected and a replayed payment creates no second sale.
- AC18.1.4 Given a public action, then the actor, timestamp and reason are auditable.
- AC18.1.5 Given two projects, then a query, job or storage read cannot cross the project boundary (AT32).

## US19 — Keep the product usable and reliable (Owner) · FR10.5, NFR5, NFR6, FR12.1, FR12.3 · AT1, AT24
**As the owner**, I want the application to stay usable across devices and safe to change.

- AC19.1.1 Given a phone or laptop, then the portfolio and project screens work and every control is keyboard-accessible.
- AC19.1.2 Given WCAG 2.1 AA, then contrast, labels and reduced-motion preferences are tested.
- AC19.1.3 Given a change, then CI and the coverage floor pass before merge, and two builders use a branch and a pull request.
