# Functional Specification — U8 Console

UI-only unit; this file is the self-contained behavioural source of truth for the console screens and their interaction states. `frontend-components.md` owns component hierarchy, props/state, interaction wiring and API integration points. U8 **owns no business record and no table**: every read is composed through the owning unit's query interface and every mutation is a command to the owning unit (`C14`; U1–U7 own all records).

Sources: `inception/units-generation/unit-of-work.md` (U8 Console definition and boundaries), `inception/units-generation/unit-of-work-story-map.md`, `inception/user-stories/stories.md`, `inception/requirements-analysis/requirements.md`, `inception/domain-design/components.md` (Console), `inception/contract-design/contract-summary.md` (C14 and unit interfaces), and `inception/refined-mockups/*`.

Stories implemented: **US1** (create a project — AC1.1.1–1.1.5), **US2** (portfolio — AC2.1.1–2.1.4), **US3** (approve across projects — AC3.1.1–3.1.7), **US4** (ask the Brain — AC4.1.1–4.1.4), **US10** (sell a product console surfaces — AC10.1.1, 10.1.3, 10.1.4, 10.1.5 delivery expiry/download-count display, 10.1.6 commission summary, 10.1.7 content-deal fields; AC10.1.2 webhook/single-sale invariant is owned by U6 and shown as confirmed-sale read model only), **US11** (see the money — AC11.1.1–11.1.5), **US13** (choose autonomy — AC13.1.1–13.1.3), **US15** (quality-first — AC15.1.1–15.1.4), **US19** (usable and reliable — AC19.1.1–19.1.3). Requirements: FR1.1, FR1.3, FR3.5–3.7, FR5.5, FR7.2, FR8.1–8.7, FR9.3, FR10.1–10.6, FR11.5, NFR2, NFR5, NFR6, NFR7, NFR10, NFR11.

## Screen and route map

All console routes are new (`src/app/console/**`) with a new console shell (`console-shell`, console CSS tokens from `refined-mockups/design-system-mapping.md`). Existing retired modules (`src/ui`, `src/foundation/{queue,rules,clock,voice,mind,shop,face}`, `src/app/{queue,activity,settings,setup}`) and legacy pages are **not modified or deleted**; existing `/signin` is reused for authentication. Console routes are owner-session-gated: an unauthenticated request is redirected to `/signin?next=<encoded console path>` before any data is read and returns to the requested console path after sign-in (the shared `/signin` accepts only validated internal `/console...` next paths and defaults to `/queue` for legacy callers); a foreign project id answers `404 NOT_FOUND` and never renders another owner's data.

| Route | Screen | Primary owning data (read/compose) | Primary commands (owner actions) |
|---|---|---|---|
| `/console` | Portfolio (home) | U1 projects/lifecycle; U2 caps; U6 confirmed money/expenses/commissions; U7 MetricsVault reach/clicks/sales/weakest gate; U4 waiting count | Open Create-a-project modal; open project; start/pause project; Open Brain/Approvals |
| `/console/approvals` | Approvals (cross-project queue) | U4 `listApprovalQueue` (Waiting + held), item preview/version/contentHash; U1 projects; U5 connection state; U6 listing/price/link; U7 plan/niche evidence | Approve / Edit / Reject (`decide`, exact version/hash); opened item from queue/studio |
| `/console/projects/[projectId]` | Project (workspace) | U1 project/lifecycle/settings; U2 budget/caps; U3 compact Brain/decision; U4 Open-only queue; U5 Instagram state/insights; U6 Sales panel; U7 Learning panel | Pause/Resume; Open Instagram/Reconnect; Run now; open Approvals item; Brain ask; learning answer/run; refund/commission actions |
| `/console/projects/[projectId]/studio` | Content studio | U4 content plans/items, render jobs/previews, quality evaluation, status | Open (moves to Approvals; never approves inline); retry failed render (local fallback); Run now |
| `/console/projects/[projectId]/brain` | Business Brain | U3 reports/strategy/latest DecisionRecord/ask history + sources; U7 patterns/playbook/confidence; U2 signals/budget window | Ask Brain (`askBrain`, cited answer or plain ungrounded refusal); prepare exactly one plan change through U7 `proposePlanChange` |
| `/console/settings` | Settings & controls (utility view) | U1 owner/lifecycle/audit; U2 caps/one-operation approvals/providers/quality evaluations; U5 Instagram per project; U6 retention/data export/deletion | Save autonomy; save settings; raise cap; authorize one over-cap operation; switch provider after evaluation; Instagram reconnect/disconnect; data export/deletion |

Navigation from the console sidebar: Portfolio, Approvals, Projects (portfolio + project list), Brain (active project Brain; disabled/chooses project when none), Studio (active project), Settings. Breadcrumb: `Workspace / Portfolio`, `Workspace / Approvals`, `Workspace / <Project> / <View>`. The sidebar collapses on desktop via a menu button and becomes a focus-trapped drawer on mobile (`aria-expanded`, Escape closes, focus returns to menu button); the last opened project id is remembered per session (browser session storage only, no PII/secrets). `AI Activity`/`Analytics`/`Notifications` in the mockup rail resolve to project activity/performance/Approvals sections when present rather than dead links.

## Read/compose boundary (U8 owns no records)

- **Reads:** U8 server-side composition modules (`src/foundation/console/view.ts` / per-screen view builders) call owning-unit typed query interfaces only: U1 `projectRepo.list/get`, lifecycle, settings, audit read; U2 `readCaps`/provider status/quality evaluations/cost estimates; U3 `listReports`/`latestStrategy`/`listDecisions`; U4 `listApprovalQueue`/`getReviewItem`/`listPlans`/`listItems`/render job status; U5 connection state + insights/project state; U6 sales/listings/refunds/commissions/content-deals/retention/privacy/delivery query ports; U7 `MetricsVault.readMetrics`/weekly analyses/playbook/experiments/ops. U8 never queries another unit's tables directly and never recomputes owning-unit arithmetic (money totals, weakest gate, margins/ROI, campaign attribution, download expiry/download counts, approval hashes come from the owning unit's query port; U8 formats them).
- **Commands:** all mutations are U8 BFF route handlers under `/api/console/*` (owner session + same-origin/CSRF + strict Zod body + project ownership via U1; each delegates to the owning unit's command and returns the new state for rendering; timeout 10 s for reads, 60 s for commands that start a job per C14):
  - `createProject` (canonical single BFF call) → U1 `projectRepo.create` first (authoritative; refusal returns 4xx field-named error and no project). Then, in the same request, if optional connect fields are supplied it calls U5 connect; if `startFirstRun` is set it calls U2 `runOnce('manual')` after create. Response 201 is `{ ok: true, project, connect: { status: 'skipped'|'connected'|'failed', field?, message? }, run: { status: 'skipped'|'started'|'refused', message? } }`; a failed optional connect or refused first run never rolls back the created project — the dialog navigates to `/console/projects/[projectId]?notice=connect_failed|run_refused` which renders a plain banner naming the field/reason. No separate create-flow HTTP calls are made by the browser.
  - `updateSettings` → U1 `projectRepo.updateSettings` (postingCadence, approvalSlaHours, businessModel preserving history); additive U1 `setAutonomyMode(projectId, mode)` (Advisory/Assisted/Autonomous, audited).
  - `setProjectLifecycle` → U1 `projectRepo.setLifecycle` (Pause/Resume) with U4 lifecycle hooks (pause holds items, resume returns them to Waiting) per unit contract.
  - `previewOperation` → additive U2 typed query port `previewOperation(projectId, { kind: 'run'|'research'|'render', targetId?, operationRef? })` returning `{ provider, estimatedCostMinor, expectedBenefit, qualityEvaluation, withinCap, capImpact }` (uses U2 `CostEstimate`/`QualityEvaluation`/`readCaps`); BFF `POST /api/console/operations/preview`. No spend, no provider call.
  - `confirmOperation` → additive U2 typed command port `confirmOperation(projectId, { operationRef, kind, estimateMinor, note })` returning a single-use operation confirmation `{ authorizationRef, operationRef, estimateMinor }`, auditing owner decision + estimate (`OPERATION_CONFIRMED`) with cap unchanged; BFF `POST /api/console/operations/confirm`. The confirmed `authorizationRef` is passed to the owning operation (`runNow`, `researchNiche`, `retryRender`) so only that one operation is authorized. `cancel` discards without spend.
  - `runNow` → U2 manual run (`runOnce('manual')` with optional confirmed operation authorizationRef, same pause/cap/single-flight/one-run-per-minute rules; visible status within 60 s; refusals plain).
  - `researchNiche` → U3 `runResearch(db, projectId, { niche })` with the project niche by default, via BFF `POST /api/console/brain/research`; returns report/strategy/droppedClaims/searchCalls; shows pre-operation cost/benefit confirmation first; refusal plain.
  - `decide` → U4 `approveItem` / `rejectItem` / `editReviewItem` with the exact item `version` + `contentHash` read from the queue; approve binds only that version; edit saves, increments version/hash and returns Waiting; reject requires one-line reason; stale tuple returns `APPROVAL_STALE` plain refusal and refreshes the item.
  - `authorizeRefund` + `refund` → U6/U4 owner refund flow: owner supplies amount ≤ remaining and note for a named sale; U6 refund command runs with an owner-minted single-use refund Authorization bound to `(saleId, amountMinor, hash)`; status Requested/Processing/Succeeded/Failed and any reconciliation state shown; no automatic retry/refund; owner sees plain failure reason and manual resolve/check actions exposed by U6 (`resolveUncertainRefund`) where applicable.
  - `authorizeOverCap` → U2 ledger `authorizeOverCap(projectId, operationRef, estimateMinor, note)` creating a single-use `over_cap` authorization with no review item; audits `OVER_CAP_AUTHORIZED`; shown read-only in pending one-operation approvals (no approve/deny action; state Active/Consumed/Expired).
  - `setPortfolioCap` → U2 ledger `setPortfolioCap(newLimitMinor, note)` (only way to change the ₹500 guard; audits `CAP_RAISED`; returns `CapView`).
  - `switchProvider` → U2 provider configuration command; shows quality evaluation first; switches configuration only (no app rewrite); refusal keeps the previous provider; an inferior provider is never suggested to save money.
  - `connectInstagram`/`reconnect` → U5 connection service (`connect`, `reconnect`); token submitted directly to server route, never rendered in DOM/props/logs/localStorage; retry idempotent (no double-post).
  - `disconnectInstagram` → U5 connection service `disconnect` (destroys stored token/expiry; queue/history untouched; audited); BFF `POST /api/console/instagram/disconnect`; owner confirm dialog in Settings per-project row (and Project Instagram panel link).
  - `askBrain` → U3 `askBrain` via project; returns cited answer, or plain refusal when ungrounded; saves DecisionRecord.
  - `proposePlanChange` → U7 `proposePlanChange` for a project's newest unused DecisionRecord proposedChange (kind `niche_change` for niche else `plan_change`); returns ReviewItem waiting in Approvals; disabled/refused when active plan exists, DecisionRecord used, owner question open after 3 failures, or attempts exhausted (`OWNER_INPUT_REQUIRED` plain message).
  - `recordOwnerAnswer`/`runWeeklyAnalysis` → U7 owner answer (`<=500 chars`) and explicit weekly run; answer never echoed in logs/responses; next week/analysis status refreshed.
  - `dataRequest` → U6 privacy request (export named format `json|csv`, or deletion request); shows running/complete/refused; retention rule and minimized financial retention explained; U1 audit link.

## Workflows

### W1 — Portfolio (`/console`)

1. Load in parallel (no waterfall) for the signed-in owner: U1 owned projects + states; U2 `readCaps`; U6 confirmed money summary (month/lifetime revenue, confirmed commissions, confirmed expenses, profit; estimates kept separate and never counted as confirmed), leads, campaign attribution and ROI from recorded facts (including named unprofitable campaigns or `not enough data` when no confirmed money); U7 portfolio performance (reach, clicks, sales, weakest gate + source numbers or `not enough data yet`); U4 waiting count. Record read failures per block so one failed read shows a banner naming the failed read, marks any stored retained values as "last updated", and never renders a fake zero.
2. Above the fold: greeting + date H1; total revenue (month and lifetime), total profit, active projects (paused or not-connected projects are visible but not counted active), total leads; signal line showing reach, weakest gate (with source numbers when measured; `not enough data yet` when none) and waiting count.
3. Projects list: rows with initials gradient thumbnail, name, Instagram followers (or `not connected`), model/niche tags, 30-day sparkline (inline SVG `role="img"` with text label), revenue, growth (positive/negative with word + label), start/pause toggle (calls lifecycle command; confirmation/state update), More menu (Open project, Open Brain, Open Approvals/Studio). Row click opens `/console/projects/[projectId]`.
4. Charts: revenue area chart (30 days) and project-performance donut with matching legend; both inline SVG `role="img"` with a text label carrying numbers; no charting library and no external font/image/script requests.
5. Rail: AI Brain chat input (posts to project Brain ask once a project is selected, or prompts to choose a project), portfolio budget (lifetime used/remaining of cap and daily project cap summary), Campaign ROI card (from U6/U7 recorded-fact query port: campaign name, attributed confirmed revenue/spend, ROI value, attribution source facts; unprofitable campaigns named with `Unprofitable` word badge; no confirmed money shows `not enough data`, never zero), today's AI activity (U1 audit/activity summary, empty state "no activity yet"), upcoming actions (scheduled/waiting counts from U4).
6. Empty state (`no projects`): first-action panel "Create your first project" opens the create dialog; loading state: skeleton rows/cards with no flash of zero; error state banner with plain read-failure name; populated state normal.
7. Weakest gate from U7: when U7 has measured data, show the weakest funnel gate and the source numbers/rates used (largest measured drop over last 7 days); when U7 is not measured or absent, show `not enough data yet` and never invent zero; if U7/U6 panels are unavailable in a slice, they are absent with a stated unavailable note, not a crash.

### W2 — Create a project modal (from Portfolio/sidebar)

1. Opens as `role="dialog"` with `aria-modal="true"` and title "Create a project"; focus moves into dialog, focus is trapped, Escape/close button closes and focus returns to the trigger; trigger retains accessible name "New project".
2. Fields: starting mode radio (Mode A new business / Mode B existing professional account), project name (required), niche (required in Mode A; type or choose one of up to three AI-proposed niches with buyer/offer/source when proposal is available/requested), business model radio (Affiliate / Digital product / Content creation / Both, each with its earning-path explanation), optional Instagram connect (token/account fields; "Connect later" allowed; project without account stays not connected and cannot publish).
3. Validation runs before submit and on blur/submit: name and niche non-blank within U1 limits; model chosen; Mode B account connect fields provided or "Connect later" chosen; inline errors name the field and keep all entered values. States: idle → validating → creating (button disabled/spinner with status) → created → error (**only U1 create field refusals**: name taken/niche empty/invalid model — field named and values kept). Optional connect failure or refused first run happens only after U1 created the project and is returned as a warning notice on the project page, never as a dialog error and never discarding the created project.
4. Submit makes ONE canonical BFF call `POST /api/console/projects` with `{ name, niche, businessModel, autonomyMode?, connect?: { providerAccountId, token }, startFirstRun: true }`. The BFF calls U1 `projectRepo.create` first; a U1 refusal returns a 4xx field-named error with no project created (dialog stays, values kept). After creation it attempts optional U5 connect (if fields supplied) and optional U2 `runOnce('manual')`; both outcomes are returned in the same response `{ project, connect: {status, field?, message?}, run: {status, message?} }` and never roll back the project. On project created: clear token, close dialog, set active project, navigate to `/console/projects/[projectId]?notice=connect_failed|run_refused` when either optional step failed/refused (the project screen renders the plain field/reason banner) or plain `/console/projects/[projectId]`; the project opens with the Brain panel visible. The browser makes no separate create-flow connect/run HTTP calls; `/api/console/instagram/connect` is only for later Reconnect in Project/Settings.

### W3 — Approvals (`/console/approvals`)

1. Owner-only queue across all owner projects, newest first, cursor/limit ≤ 50, showing only Waiting items plus held items with a held badge; 0 items shows "Nothing waiting — the next run is at 04:00 IST".
2. Each approval card shows: project name/link, item type, age, caption preview, `#ad` disclosure when affiliate (line 1), listing details (what is sold, price formatted from integer paise, what buyer receives, real `/buy` or `/go` link), DM reply content itself (to + text) when kind `dm_reply`, plan/niche change with one change statement, evidence and confidence, and version/contentHash badge. Never show a secret, provider payload, customer PII or raw content beyond the item preview.
3. Actions on each card: **Approve** (optional schedule time; binds the current version/contentHash via U4 `approveItem`; only that version is approved; shows scheduled or queued state; while request in flight button disabled; stale refusal shows plain message and refreshes card), **Edit** (opens editor for caption/disclosure/link/price/text; save calls U4 `editReviewItem` and invalidates approval, returning item to Waiting with new version/hash; cancel keeps original), **Reject** (requires one line of reason; empty disabled; submit calls `rejectItem`; card leaves queue; next run redrafts from reason; shows confirmation).
4. Opened items from project queue/studio focus/scroll this card (query `?item=<itemId>`), never approve inline outside Approvals.
5. States: paused project items held with banner explaining nothing publishes until resume; disconnected Instagram shows publishing blocked banner; error banner plain; empty; loading skeleton; stale/hash mismatch clears decision and asks again.

### W4 — Project screen (`/console/projects/[projectId]`)

1. Header: project name H1, niche, business-model tag, lifecycle state + control (Pause/Resume; paused reason shown; pause confirms held items), Open Instagram (U5 state link).
2. KPI row: revenue, reach, clicks (three sources kept separate and labeled; native Instagram clicks vs tracked link clicks never merged without labels), conversions/sales; each figure labels its source and window; unmeasured values show `not enough data yet` rather than zero; all values via owning-unit query ports.
3. Queue panel: **Open-only** items from U4 (caption preview/type/age/status); clicking Open navigates to `/console/approvals?item=<id>`; no approve/edit/reject controls here. Empty "Nothing waiting — the next run is at 04:00 IST".
4. Brain panel: compact U3/U7 evidence-backed summary, last decision, one "Prepare plan change" action (U7 propose from the latest unused DecisionRecord; disabled/refused if an active plan/owner question exists; opens Approvals after success) and "Ask the Brain" link/screen.
5. Instagram panel: connection state — `connected` (handle, token expiry, Reconnect), `token-expiring` (warning with expiry date), `reconnecting` (progress, publishing blocked), `reconnect-failed` (plain reason + retry), `not connected` (banner; publishing blocked; reconnect/connect action). Reconnect never leaks token; retry idempotent.
6. Budget panel: portfolio lifetime spent/remaining of current cap (default ₹500), project daily spent/remaining of current cap (default ₹10), reset at 00:00 IST; progress bars have accessible text values; cap reached shows exact reason and remaining time/amount with choices Wait, authorize one over-cap operation, raise cap (links to Settings controls).
7. **Sales panel** (U6; present when U6 data is available, otherwise stated absent state): confirmed revenue, confirmed commissions, confirmed expenses, profit (confirmed separate from estimate; no confirmed money → ROI `not enough data`); **Campaign ROI table** (campaign name, attributed confirmed revenue, expense/spend, ROI, attribution source facts; unprofitable campaigns named with `Unprofitable` badge and source numbers from U6/U7 recorded-fact query port); offers/listings status; sales list with amount/currency/state, `DeliveryPending` visible, and **delivery/download state** (download link expiry date = issued + 7 days, download count / max 5, states Issued/Downloaded/Exhausted/Expired/Revoked from U6 delivery query port — U6 enforces expiry and download limit); refund action form (sale, amount ≤ remaining, reason; calls `authorizeRefund`/`refund`; Processing/Succeeded/Failed states and manual resolve where applicable); commission import summary (confirmed kept separate from estimates); **content deals table** (deal title/clientRef, deliverables list with per-deliverable approval state, deal state Draft/Active/DeliverablesSubmitted/Approved/Paid/Completed/Cancelled, owner-confirmed payment flag + timestamp, amount/currency; read-only from U6; no automated invoice); privacy/retention link; no customer PII beyond minimized reference/masked contact and no card data.
8. **Learning panel** (U7; present when U7 data is available, otherwise stated absent state): latest weekly analysis state (`NotEnoughData` → "not enough data"), weakest gate, pattern/patternSummary, active/retired playbook with confidence and evidence rows, experiment status/result/target, owner question after three failures with answer textarea (1–500 chars) and Submit `recordOwnerAnswer`; "Run weekly analysis" owner action; no automatic plan creation beyond U7 rules; answer text never echoed in logs or list responses.
9. Activity/AI activity list (U1 audit summary, bounded) and Run now button (U2 command; before starting an expensive run opens the W8 pre-operation cost/expected-benefit/quality confirmation; shows plain refusal if paused/rate-limited). States: loading skeletons, error banners, empty, populated, paused, disconnected, budget exhausted, failed job, owner question pending.

### W5 — Content studio (`/console/projects/[projectId]/studio`)

1. Shows one idea's three format cards (Reel, carousel, single image) with preview thumb (inline SVG/gradient/rendered media), format line (format + status), objective/campaign tag, and **Open** action only (navigates to `/console/approvals?item=<reviewItemId>` once submitted; submitting/opening never approves).
2. Render status per card: queued/rendering with progress/status, rendered, render-failed with plain reason + Retry and guaranteed local fallback, opened (submitted to Approvals), approved (shows scheduled time). No external renderer/provider call in browser; all rendering through U4 render job commands and local guaranteed path; Canva conditional if OAuth/entitlement/export tested; never silently downgrade quality.
3. Actions: "Run now" (produce new drafts via U2) when no active job; retry render (U4 command using local fallback if preferred provider failed); Open (to Approvals). Starting a run, render or retry opens the W8 pre-operation confirmation (provider, estimated cost, expected benefit, quality evaluation, Proceed/Cancel) before execution; opening/submitting to Approvals is never an approval. Empty state explains no drafts yet and offers Run now; error banner plain; job status visible within 60 s.

### W6 — Business Brain (`/console/projects/[projectId]/brain`)

1. H1 "It knows the business."; hero core/rings/scanline decorative with `aria-hidden="true"` and animation disabled under `prefers-reduced-motion`.
2. Signals: Market, Content, Offer and Budget cards, each showing its inputs, a 7-day window and the formula used; values come from owning units (U3 research/strategy, U7 MetricsVault/ops, U2 caps/budget); when unmeasured, show "not enough data" and never invent a number.
3. Memory: playbook patterns with evidence/source and confidence (U7), niche rule (current niche and change requires approval), affiliate-first rule; retired patterns retained and visible with retired badge.
4. Conversation: ask input (labelled "Ask the Brain"), send button; calls `askBrain`; response area distinguishes **fact** (with cited source/number), **estimate** (assumptions + range), **hypothesis** (labeled as hypothesis), and **creative suggestion**; ungrounded answers show plain refusal and no invented answer; sources listed with links; loading state; failure plain + retry.
5. Last decision: objective, hypothesis, evidence, expected, actual, evaluation, next from U3 latest DecisionRecord; "Prepare plan change" creates exactly one U7 PlanChange/ReviewItem from the latest unused proposedChange and shows link/status; no more than one active; if no proposedChange show "No change waiting".
6. Empty state: no research/strategy yet shows "Research this niche" (U3 `runResearch` via `POST /api/console/brain/research`, defaulting to project niche, after the W8 pre-operation cost/benefit confirmation) and Run now actions rather than blank; research returns report/strategy/droppedClaims/searchCalls and shows plain refusal; errors plain; project ownership enforced.

### W7 — Settings & controls (`/console/settings`)

1. Utility view; sections with labelled controls: **Autonomy** segmented radio (Advisory / Assisted / Autonomous) showing exact effect inline and that public actions still need approval; save calls U1 `setAutonomyMode` (audited); save-in-progress disabled state; save-failed keeps previous value named.
2. **Spending caps**: portfolio lifetime spent/remaining/cap, per-project daily spent/remaining/cap and reset 00:00 IST; WAI/tabular display; three owner choices at a cap: Wait, authorize one specific over-cap operation (opens form operationRef/estimate/note → U2 `authorizeOverCap`; shows pending one-operation approvals list with owner, amount, reason, time and read-only status Active/Consumed/Expired), or raise cap (form newLimitMinor + note → U2 `setPortfolioCap`; the only way to change the ₹500 guard; audit `CAP_RAISED`); never silently downgrades provider.
3. **One-operation approvals**: read-only pending `over_cap` authorizations list with owner, amount, reason, time and state (`Active` / `Consumed` / `Expired`); C14 creates a single-use authorization directly at owner click with no review item, so there are no approve/deny buttons here and no revoke command — the list only shows status and explains that it does not change the default cap or unblock other operations.
4. **Providers**: model, video, image/design, search and renderer provider groups; each shows current provider, quality evaluation and expected benefit/cost; switch shows evaluation first and applies via U2 configuration command only when allowed; refusal keeps previous value with plain reason; no inferior-provider upsell; selected provider recorded on operations (U2/U3/U4).
5. **Security**: owner account identity (email/name from session), 30-day session policy text, 5 failed attempts/minute rate-limit policy text, audit log link/summary; no secrets or tokens displayed.
6. **Instagram**: per-project connection state list (connected/token-expiring/not connected/reconnect-failed) with Reconnect action (U5) and Disconnect action (U5 `disconnect`, confirm dialog; destroys token/expiry, queue/history untouched, audited); token never shown after submission; retry idempotent.
7. **Data**: export (format `json|csv` → U6 privacy request/U1 export route), deletion request (U6 privacy deletion) with retention rule per data type and minimized financial retention statement; states running/complete/refused; audit entry shown; no customer data in logs.
8. Error/loading/empty states: sections load independently (Suspense/skeletons), a failed read shows banner naming section and keeps stored values marked "last updated"; save progress/failure states as above.

### W8 — Quality-first pre-operation confirmation (Run, Research, Render and other expensive operations)

1. Before any expensive operation (manual Run now, U3 research, U4 render/retry or other model/video/search/render operation), U8 opens `PreOperationConfirmPanel` (dialog or inline panel) by calling `POST /api/console/operations/preview` → additive U2 `previewOperation(projectId, {kind, targetId?, operationRef})`. The panel shows **provider** (chosen by quality-first selection), **estimated cost** (integer paise formatted), **expected benefit** (plain sentence from owning unit), **quality evaluation** result, and cap impact (within cap / which cap reached); no provider call or spend happens on preview.
2. Owner choices: **Proceed** (calls `POST /api/console/operations/confirm` → additive U2 `confirmOperation(...)` which audits the owner decision and estimate as `OPERATION_CONFIRMED`, returns a single-use `authorizationRef` for that operationRef+estimate, and leaves default caps unchanged) then the owning operation runs with that reference; **Cancel** closes with no spend. If a cap is reached, the panel shows the cap reason and offers the three cap choices (Wait / authorize one over-cap operation / raise cap) instead of Proceed.
3. Only the confirmed operation runs; the authorization is single-use and bound to `operationRef` + `estimateMinor`; a different operation/amount cannot reuse it. If the estimate changed since preview, the operation refuses with a plain message and the panel refreshes the estimate; nothing is executed unconfirmed and quality is never silently downgraded. The confirmation is audited with owner, time, amount, reason and operationRef; no secret/PII in UI/logs.

## Cross-cutting interaction rules

### States

| State | Where | Behaviour |
|---|---|---|
| Empty | Portfolio (no projects), Approvals (nothing waiting), Studio/Brain (no drafts/research), Activity | First-action panel or explicit empty sentence; never a blank/broken screen |
| Loading | Every screen/section | Skeleton rows/cards; no flash of zero; server reads in parallel where independent |
| Error | Any read/write | Banner naming failed read/action in plain words; stored values retained marked "last updated"; retry where safe; no raw stack/code |
| Populated | All screens | Normal screen with labelled numbers |
| Paused | Project/Approvals/Portfolio row | Project state visible, not counted active; items held; nothing publishes; Resume |
| Disconnected | Project/Portfolio/Settings | Banner; publishing blocked; Connect/Reconnect |
| Pending approvals | Portfolio/Approvals/Project queue | Waiting count and cards; approve/edit/reject only on Approvals |
| Budget exhausted | Project/Brain/Settings | Reason, remaining budget/time; Wait / one over-cap / raise cap |
| Failed job | Studio/Brain | Plain reason + retry; inputs kept; no silent drop |
| Render failure | Studio | Plain reason + retry; local fallback guaranteed |
| Owner question | Project/Learning/Brain | Question text and answer form after three failed changes; no fourth plan until answered |

### Create-project modal state machine

```mermaid
stateDiagram-v2
  [*] --> Idle : open modal, focus moves inside, trigger stored
  Idle --> Validating : submit or blur
  Validating --> Idle : field error named, values kept
  Validating --> Creating : valid payload
  Creating --> Created : U1 project created (optional connect/run warnings carried)
  Creating --> Error : U1 create field refusal only (field named, values kept)
  Error --> Idle : edit/retry
  Created --> [*] : close, navigate to project (?notice=connect_failed|run_refused when warnings)
  Idle --> [*] : Escape/close returns focus to trigger
```

### Approval item states

```mermaid
stateDiagram-v2
  [*] --> Waiting : item submitted by owning unit
  Waiting --> Approved : Approve exact version and contentHash
  Waiting --> Rejected : Reject with one-line reason
  Waiting --> Waiting : Edit saves -> new version/hash, approval invalidated
  Waiting --> Held : project paused
  Held --> Waiting : project resumed
  Approved --> Waiting : Edit after approval invalidates approval
  Approved --> Held : project paused (approved-but-unscheduled)
  Held --> Waiting : resume holds until re-decided as required by U4
  Approved --> [*]
  Rejected --> [*]
```

### Instagram connection states

```mermaid
stateDiagram-v2
  [*] --> NotConnected
  NotConnected --> Connected : credential verified
  Connected --> TokenExpiring : expiry near warning date
  TokenExpiring --> Reconnecting : Reconnect
  Connected --> Reconnecting : Reconnect
  Reconnecting --> Connected : success, publishing restored
  Reconnecting --> ReconnectFailed : plain reason
  ReconnectFailed --> Reconnecting : retry (idempotent)
  Connected --> NotConnected : disconnect/revoke
```

### Cap and one-operation authorization states

```mermaid
stateDiagram-v2
  [*] --> UnderCap
  UnderCap --> DailyCapReached : project daily cap reached (reset 00:00 IST)
  UnderCap --> LifetimeCapReached : portfolio lifetime cap reached
  DailyCapReached --> UnderCap : next IST day or owner raises/sets cap
  LifetimeCapReached --> OverCapAuthorized : owner authorizes one named operation
  LifetimeCapReached --> CapRaised : owner raises portfolio cap (audited)
  OverCapAuthorized --> UnderCap : single-use authorization consumed
  CapRaised --> UnderCap
```

### Accessibility, responsive and privacy rules

- WCAG 2.1 AA on every screen: body/large text contrast ≥ 4.5:1/3:1, non-text focus/border/chart contrast ≥ 3:1, visible 2px crimson outline with 2px offset on every control (including switch/tabs/icon buttons), labelled inputs/controls, tabs `role="tablist"/role="tab"/aria-selected`, switch accessible name/state, drawer `aria-expanded`, modal/drawer focus trap + Escape + focus return, status dot **and** word, charts/art text alternatives (`role="img"` + numeric text label; decorative art `aria-hidden`), `prefers-reduced-motion` stops orb/rings/scanline/waveform, touch targets ≥ 44px where practical (icon buttons 36–44px), usable at 200% zoom and 360–1440px responsive breakpoints (≥1180 4 KPI columns, 1000–1180 2 columns/rail below, 760–1000 sidebar visible compact queue, <760 sidebar drawer 1 column, <520 one column).
- No external fonts/icon packs/chart libraries/analytics/third-party scripts; inline SVG icons/charts; system font fallbacks for Cormorant/Inter/JetBrains tokens; palette tokens live in new console CSS, never modifying retired `src/ui/tokens.css`.
- Security/privacy: owner session required before reads; every mutation owner-only + same-origin CSRF + strict Zod + project ownership; no secret/token/PII in HTML props/localStorage/logs/audit/screenshots; connection token only posted to server route and masked; no `dangerouslySetInnerHTML`; no customer data in log/export beyond owning unit policy; error messages plain never stack/code; U8 owns no tables/migrations and writes no unit records directly.
- Quality-first: before an expensive operation, the W8 confirmation panel shows provider, estimated cost, expected benefit and quality evaluation; owner Proceed calls U2 `confirmOperation` auditing owner decision + estimate for that one operation (cap unchanged) and Cancel spends nothing; switch only via evaluation; never suggest inferior provider to save money; cap choices Wait / one over-cap / raise; after cap exhaustion original inputs preserved.
- Verification (Playwright gate — Bolt 8): new Playwright specs under `tests/e2e/console*.spec.ts` added to `npm run test:e2e` covering: sign-in redirect to portfolio; 4-project seeded portfolio p95 <2 s warm and active/paused/disconnected counts; weakest gate with source numbers vs "not enough data yet"; empty install; create-project modal validation/focus trap/Escape/focus return/create+optional connect failure preserving values; Approvals caption/disclosure/price/link/plan/niche evidence and approve (binds exact version), edit (invalidates to Waiting), reject requires reason; DM response review; paused held; project KPI labels/sources, Open-only queue opens Approvals, Brain ask cited/refusal/labels, Instagram states/Reconnect, Budget caps and choices, Sales panel (confirmed vs estimate, delivery pending visible, refund flow states), Learning panel (NotEnoughData, pattern/confidence, owner question answer); studio render failure retry/local fallback and Open→Approvals; Brain signals formulas/no invented numbers/memory/retired kept/last decision/prepare one plan change; Settings autonomy save/failure, caps/raise/over-cap pending list, provider switch evaluation/refusal, security labels, Instagram list, data export/deletion states; axe scan zero violations on every console screen; keyboard path Portfolio → Approvals → approve/edit/reject → Project → Settings → export; modal/drawer focus trap; reduced-motion pass; 200% zoom; phone/laptop viewports; no secrets/PII in DOM/bundle/screenshots; no external requests/chart/font libraries; existing legacy e2e suite stays green.

## State transitions of console page views

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Populated : reads succeed with data
  Loading --> Empty : reads succeed with no records
  Loading --> Error : read fails (banner, retained values marked last updated)
  Error --> Loading : Retry
  Populated --> Loading : refresh after mutation/job
  Empty --> Populated : first command creates data
```
