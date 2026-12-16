# Frontend Components — U8 Console

This file owns the component hierarchy, props/state design, interaction flows, form validation rules and API integration points for the console. Behavioural workflows and screen states are specified in `functional-spec.md`; U8 owns no business record or table and every mutation delegates to the owning unit through the console BFF layer.

## Rendering model and module layout

- **Route tree (new, additive):**
  - `src/app/console/layout.tsx` — console shell (sidebar/drawer, brand, Brain card/waveform, breadcrumb, active-project context, toast/live region), imports `src/app/console/console.css`.
  - `src/app/console/page.tsx` — Portfolio.
  - `src/app/console/approvals/page.tsx` — Approvals.
  - `src/app/console/projects/[projectId]/page.tsx` — Project.
  - `src/app/console/projects/[projectId]/studio/page.tsx` — Content studio.
  - `src/app/console/projects/[projectId]/brain/page.tsx` — Business Brain.
  - `src/app/console/settings/page.tsx` — Settings & controls.
- **Server/client split:** pages are React Server Components reading through `src/foundation/console/*` view builders (owning-unit query ports only) with `Suspense` skeletons around independent blocks; interactive controls are small `'use client'` components in `src/components/console/*` that POST to `/api/console/*` BFF route handlers and call `router.refresh()`. No client-side business arithmetic or cross-unit data fetching; no client component receives secrets/tokens; all server data passed to client components is serialized, minimized and safe.
- **Console view builders (U8, no records):** `src/foundation/console/portfolioView.ts`, `projectView.ts`, `approvalsView.ts`, `studioView.ts`, `brainView.ts`, `settingsView.ts`, `format.ts` (paise/IST date/greeting/plural formatting only; no domain totals), `types.ts`, `errors.ts`. Each view builder calls typed owning-unit query ports in parallel and returns `{ ok: true; data } | { ok: false; failedSection; message; retained? }`; no table imports outside unit query modules; never recomputes totals/hashes/weakest gate.
- **Console BFF routes (U8, delegate only):** `src/app/api/console/shared.ts` (owner session guard + same-origin CSRF for writes, strict Zod body reader, ownership check via U1, error-to-plain-message mapping with closed error codes, no stack/secret/PII in responses/logs). Route handlers:
  - `POST /api/console/projects` → **single canonical create call**: U1 `projectRepo.create` first; on U1 refusal returns 4xx field error and no project; then optional U5 connect and optional U2 `runOnce('manual')` when `startFirstRun` requested; response `{ ok:true, project, connect:{status:'skipped'|'connected'|'failed',field?,message?}, run:{status:'skipped'|'started'|'refused',message?} }` (HTTP 201) never rolls back the project for optional failures; dialog navigates to `/console/projects/[projectId]?notice=connect_failed|run_refused` for warnings.
  - `POST /api/console/settings` → U1 `updateSettings` / additive `setAutonomyMode`; validates patch.
  - `POST /api/console/projects/[projectId]/lifecycle` → U1 `setLifecycle` (Pause/Resume with U4 hooks).
  - `POST /api/console/operations/preview` → additive U2 `previewOperation` (provider, estimatedCostMinor, expectedBenefit, qualityEvaluation, withinCap/capImpact; no spend/provider call); `POST /api/console/operations/confirm` → additive U2 `confirmOperation` (audits `OPERATION_CONFIRMED`, returns single-use authorizationRef, cap unchanged).
  - `POST /api/console/run` → U2 `runOnce('manual')` with optional confirmed `authorizationRef` (60 s timeout/visible status).
  - `POST /api/console/brain/research` → U3 `runResearch(db, projectId, { niche })` defaulting to project niche; returns report/strategy/droppedClaims/searchCalls; pre-operation confirmation required first.
  - `POST /api/console/decide` → U4 `approveItem`/`rejectItem`/`editReviewItem` with exact `version` + `contentHash`.
  - `POST /api/console/refunds` → U6/U4 owner `authorizeRefund` + `executeRefund` flow; `POST /api/console/refunds/[refundId]/resolve` → U6 manual check/confirm_refund/confirm_not_refunded.
  - `POST /api/console/caps/raise` → U2 `setPortfolioCap`; `POST /api/console/caps/overcap` → U2 `authorizeOverCap`.
  - `POST /api/console/providers/switch` → U2 provider configuration with quality evaluation gate.
  - `POST /api/console/instagram/connect` → U5 connect/reconnect; `POST /api/console/instagram/disconnect` → U5 `disconnect` (token sent only to server; generic safe state returned).
  - `POST /api/console/brain/ask` → U3 `askBrain`; `POST /api/console/brain/plan-change` → U7 `proposePlanChange` for latest unused DecisionRecord.
  - `POST /api/console/learning/answer` → U7 `recordOwnerAnswer`; `POST /api/console/learning/run` → U7 owner weekly analysis.
  - `POST /api/console/studio/retry` → U4 render retry with local fallback; `POST /api/console/studio/open` → U4 submitForReview OR navigate to existing ReviewItem.
  - `GET /api/console/portfolio`, `GET /api/console/approvals`, `GET /api/console/projects/[projectId]`, `GET /api/console/settings` optional JSON reads for refresh/tests; pages normally call view builders server-side.
  - `POST /api/console/data/requests` → U6 privacy request (export/deletion); `GET` owner export uses existing U1 `/api/export` or U6 privacy route.
  - Note: any operation lacking an owning-unit command in current U1–U7 modules must be added as an **additive typed port on that owning unit** (U1 `setAutonomyMode`, U2 `previewOperation`/`confirmOperation`/provider config command, U3 research call is existing `runResearch`); U8 never writes another unit's table.

## Design tokens and CSS (new, additive)

`src/app/console/console.css` defines the console palette/typography/spacing/radius/focus/motion tokens from `refined-mockups/design-system-mapping.md` — `--bg #080708`, `--panel #141113`, `--line #2b2024`, `--text #f3eded`, `--muted #a89ba0`, `--muted-2 #8a7c82`, `--crimson #ff2e4d`, `--crimson-2 #ff7086`, `--deep-red #7a0f1a`, `--blood #a31424`, `--bone #efe4d2`, `--champagne #d8b98a`, `--gold #c9a96a`, `--green #5fe0a0`; radii/spacing scale 4/8/12/16/24/32; display font stack `"Cormorant Garamond", Georgia, "Times New Roman", serif` for headings only (never numerals), body `Inter, system-ui, -apple-system, "Segoe UI", sans-serif`, tabular `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace`; no font downloads. Focus ring `2px solid var(--crimson)` with `2px` offset; `@media (prefers-reduced-motion: reduce)` disables orb/rings/scanline/waveform/transitions. Legacy `src/ui/tokens.css` is not modified. Console root includes a class marker so console CSS can visually own the `/console` viewport without editing retired legacy pages; legacy `/`, `/queue`, `/activity`, `/settings`, `/setup` pages and tests remain untouched.

## Shared shell components (`src/components/console/shell/*`)

| Component | Type | Props / state | Responsibilities |
|---|---|---|---|
| `ConsoleShell` | Server layout wrapper + Client nav island | `ownerName`, `projects: {projectId,name,state}[]`, `activeProjectId?`, `autonomy?`, `children` | Landmarks: `<aside>` sidebar (brand, nav links, Brain card/waveform), `<header>` breadcrumb/active-project switcher/greeting, `<main id="console-main">`; skip link; toast/live region. |
| `SidebarNav` | Client | `items` (Portfolio `/console`, Approvals `/console/approvals`, Projects `/console`, Brain active project or `/console`, Studio active project or `/console`, Settings `/console/settings`), `collapsed`, `onToggle` | `nav aria-label="Console"`, `aria-current="page"`; desktop collapse button and mobile drawer open/close; active project links disable/choose project; Brain card decorative waveform `aria-hidden` with reduced motion. |
| `MobileDrawer` | Client | `open`, `onClose`, `returnFocusRef` | Scrim, focus trap, Escape close, focus return to menu button; `aria-expanded` on trigger. |
| `Breadcrumb` | Server | `trail: {label,href?}[]` | `nav aria-label="Breadcrumb"`; Workspace / Portfolio / Approvals / `<Project>` / `<View>`; create-project modal is not a breadcrumb destination. |
| `Panel` | Server primitive | `title`, `headingLevel`, `id`, `actions?`, `children`, `state?` | `section` + `aria-labelledby`; panel/card styling. |
| `KpiCard` | Server primitive | `label`, `value`, `delta?`, `sourceNote?`, `icon?`, `testId?` | Uppercase label, sans value, optional delta with word/sign; labels and source notes always visible; `not enough data` string supported. |
| `StatusBadge` | Server primitive | `tone: 'positive'|'warning'|'neutral'|'danger'`, `label` | Dot **and** word; never colour alone. |
| `Banner` | Server/Client | `tone`, `title?`, `children`, `action?`, `role='status'|'alert'` | Read-error/success/held/disconnected/budget banners; plain sentences, no codes/stacks. |
| `Skeleton` | Server | `rows?`, `variant: 'text'|'card'|'kpi'|'row'` | Loading skeleton rows/cards without flashing zero, `aria-busy` on container. |
| `EmptyState` | Server | `title`, `sentence`, `action?`, `testId?` | First-action panel or explicit empty sentence. |
| `ModalDialog` | Client | `open`, `onOpenChange`, `title`, `labelledBy?`, `returnFocusRef`, `children` | `role="dialog" aria-modal="true"`, focus trap, Escape/close, restore focus, scroll lock, scrim; used by CreateProjectDialog and confirm dialogs. |
| `Tabs` | Client (optional within Project) | `tabs: {id,label,panelId}[]`, `selected`, `onSelect` | `role="tablist"`, `role="tab"`, `aria-selected`, arrow-key navigation; panels `role="tabpanel"`. |
| `InlineChart` | Server | `kind: 'area'|'donut'|'sparkline'|'progress'`, `series/labels`, `ariaLabel`, `height?` | Inline SVG only, no library; `role="img"` + `<title>`/`aria-label` numeric summary; decorative paths `aria-hidden`; progress bars expose `role="progressbar"` with valuetext. |
| `JsonForm`/`Field` | Client primitives | `label`, `hint?`, `error?`, `required?`, `inputProps` | Labelled inputs (visible label or `aria-label`), `aria-invalid`, `aria-describedby` error id, error summary live region; validation messages name the field; preserves values on error. |
| `ConfirmAction` | Client | `label`, `confirmLabel`, `description`, `onConfirm`, `busy` | Danger/irreversible actions (Pause, Reject, Refund, Delete data) confirm inline or dialog; disabled while busy; result live announced. |

## Screen component hierarchies

### W1 Portfolio (`/console`)

`PortfolioPage` (Server)
- `ConsoleShell`
  - `PortfolioHeader` → `H1` greeting + date; `KpiGrid` with `KpiCard`s: Total revenue (month + lifetime), Total profit, Active projects, Total leads.
  - `SignalLine` → reach, weakest gate (`WeakestGateBadge`: `root cause` label + `factsUsed/source numbers` or `not enough data yet`), waiting count link to Approvals.
  - `ProjectsPanel` → `ProjectRow[]`:
    - `ProjectThumb` (gradient initials, `aria-hidden`), `ProjectSummary` (name link, followers/handle or `not connected`, model/niche tags), `Sparkline` (`role="img"`), revenue, growth (`StatusBadge` word + delta), `LifecycleToggle` (Client: Start/Pause button → `POST /api/console/projects/[id]/lifecycle`), `ProjectMoreMenu` (Client menu: Open project, Open Brain, Open Studio, Open Approvals).
    - Empty: `EmptyState` "Create your first project" + `OpenCreateProjectButton`; Loading: `ProjectRowSkeleton`; Error: `Banner` naming failed read with retained rows marked `last updated`.
  - `ChartsRow` → `RevenueAreaChart` (`InlineChart area`, 30-day data, text summary), `PerformanceDonut` (`InlineChart donut`, legend with percentages matching donut).
  - `PortfolioRail` → `BrainCardMini` (Client ask input disabled until project chosen; posts to `/api/console/brain/ask` with chosen project), `PortfolioBudgetCard` (cap usage + progress + reset text), `CampaignRoiCard` (Server: campaign rows with attributed confirmed revenue, spend/expense, ROI, attribution source facts from U6/U7 query port; `Unprofitable` word badge names unprofitable campaigns; `not enough data` when no confirmed money), `TodayActivityCard` (U1 audit lines, empty "no activity yet"), `UpcomingActionsCard` (waiting/scheduled counts).
  - `CreateProjectDialog` (Client, rendered once in shell) opens from `OpenCreateProjectButton` and sidebar "New project".
- View data: `PortfolioView` `{ owner: {name}, projects: ProjectRowView[], summary: {monthRevenueMinor, lifetimeRevenueMinor, profitMinor, activeCount, totalLeads}, signal: {reach, weakestGate:{gate,numbers}|null, waitingCount}, charts: {revenue30d, projectShare}, campaignRoi: {available:boolean, rows:[{campaignId,name,revenueMinor,spendMinor,roi:number|null,attributionFacts:string[],unprofitable:boolean}]}, budget: {portfolioCapMinor, portfolioSpentMinor, dailyCaps}, today, upcoming }`. All totals and ROI/attribution from U6/U7/U2/U1/U4 query ports; U8 formats.

### W2 Create a project (`CreateProjectDialog`, Client)

- State: `{ step: 'idle'|'validating'|'creating'|'created'|'error', mode: 'A'|'B', name, niche, nicheSuggestions? (up to 3 with buyer/offer/source), businessModel: 'affiliate'|'own_product'|'content'|'both', connect: {enabled, providerAccountId?, token?}, errors: Record<field,string>, submitError?, createdProjectId?, warnings?: {connect?:string, run?:string} }`.
- Validation (client + server authoritative): name trimmed 1–100 (U1 limit; required); niche trimmed 1–200 required for Mode A (or chosen suggestion), optional/derived for Mode B if account provides; businessModel one of four required; if connect enabled require account id/token fields non-blank; mode B requires either connect fields provided or explicit "Connect later" checkbox; never drop unknown server errors; server field errors mapped to named fields with values retained.
- Flow (canonical single call): open → focus first field; submit validation → `validating`; valid → `creating` (button disabled, `role="status"` "Creating project…"); **one** fetch `POST /api/console/projects` with `{ name, niche, businessModel, autonomyMode?, connect: connect.enabled ? { providerAccountId, token } : undefined, startFirstRun: true }`. The BFF creates via U1 first, then attempts optional U5 connect and optional U2 first run in the same request, returning `{ ok: true, project, connect: {status,field?,message?}, run:{status,message?} }`; U1 refusal returns 4xx mapped to fields with no project and leaves dialog in `error` with values kept/focus error summary. On `created`: response warnings for connect/run are carried in the redirect query (`?notice=connect_failed|run_refused`), token cleared, toast "Project created", dialog closes, navigate `/console/projects/[newId]` (with notice when warnings exist) where the project page displays the plain warning banner; project remains created even if optional connect/first run failed. The browser makes no separate create-flow connect/run calls. Escape/close returns focus to trigger; no secret kept in state after submit or on close; never log token.

### W3 Approvals (`/console/approvals`)

`ApprovalsPage` (Server)
- `ConsoleShell` → `H1 Approvals`
- Global banners: paused-project-held notice; disconnected publishing blocked notice; error banner; empty state `Nothing waiting — the next run is at 04:00 IST`.
- `ApprovalQueue` → `ApprovalCard[]` from `ApprovalQueueEntryView`:
  - Header: project name/link, `kind` badge, age, `StatusBadge` state (Waiting / Held), version/hash short badge.
  - Body by kind:
    - content / dm_reply: thumbnail/gradient, caption preview (full text for DM reply with to), `#ad` disclosure line 1 indicator, link `/go` or `/buy`, media alt/format, scheduled suggestion.
    - listing: what is sold, price formatted paise, what buyer receives, checkout link, approval/version status.
    - plan_change / niche_change: one change (current → proposed), evidence `{decisionId, observed, expected}`, confidence/pattern; niche badge "needs owner approval"; never auto-applied.
  - `ApprovalCardActions` (Client): `ApproveButton` (opens optional schedule input `When should it go out?`, `Approve at this time` disabled until valid or immediate approve), `EditButton` (opens `ApprovalEditDialog` fields by kind: caption/disclosure/media/link for content; price/what buyer receives for listing; text/to for DM; no kind payload forbidden), `RejectButton` (opens inline form labelled "Why not? (one line)" required trimmed 1–500; Reject disabled until non-empty).
  - Mutations POST `/api/console/decide` with `action`, `projectId`, `itemId`, `version`, `contentHash` (+ patch/reason/schedule). Busy state disables action buttons; success removes/updates card and refreshes; `APPROVAL_STALE`/`INVALID_STATE` shows plain Banner "This item changed while you were deciding — review the latest version" and refreshes without applying decision. Keyboard/DOM order on card: Edit → Reject → Approve (reason read before last two), matching existing mockup/Focus order.
- Query params: `?item=<itemId>` scrolls/focuses card (server passes highlight id to Client `useEffect` focus), `?cursor=`/`?limit<=50` pagination.
- View data: `ApprovalsView` `{ items: ApprovalCardView[], nextCursor, banners: {heldProjects, disconnectedProjects}, empty }`; U4 owns preview/hash/state; U5 connection; U6 listing detail/price; U7 evidence/confidence.

### W4 Project (`/console/projects/[projectId]`)

`ProjectPage` (Server; notFound/404 for foreign/unknown)
- `ConsoleShell` → `ProjectHeader`: H1 name, niche, `ModelTag`, `StatusBadge` lifecycle, `LifecycleControl` (Client Pause/Resume confirm → lifecycle endpoint), `OpenInstagramLink` (U5 state).
- Banners: paused reason, disconnected, error (section-specific), budget exhausted (cap reason/time + choices links).
- `ProjectKpiRow` → `KpiCard` revenue, reach, clicks (split by source labels `Instagram native` / `Tracked links`, definition text), conversions/sales; unmeasured shows "not enough data yet".
- `ProjectQueuePanel` → Open-only `QueueRow[]` from U4 with caption/type/age/status and `Open` link to `/console/approvals?item=<id>`; empty sentence; no approval controls.
- `BrainPanelCompact` → evidence summary, last decision summary, `BrainAskBox` (Client inline ask posting `/api/console/brain/ask`, answer with labels/sources), `PreparePlanChangeButton` (Client → `/api/console/brain/plan-change`, disabled/refusal state), link to full Brain.
- `InstagramPanel` → handle, token expiry text (never token), `StatusBadge`, `ReconnectInstagramButton` (Client → `/api/console/instagram/connect`), Disconnect control (`ConfirmAction` → `POST /api/console/instagram/disconnect`, token destroyed, queue/history untouched, audited), states connected/token-expiring/reconnecting/reconnect-failed/not connected with plain reason/retry.
- `BudgetPanel` → `InlineChart progress` portfolio lifetime (spent/remaining/cap), daily project (spent/remaining/cap, reset 00:00 IST); cap reached action links to Settings; text values accessible.
- `SalesPanel` (U6 conditional; absent `Panel` with stated "Sales is not available in this build" when U6 data unavailable): confirmed revenue/commissions/expenses/profit; estimates separate; ROI `not enough data` if no confirmed money; `CampaignRoiTable` (campaign name, attributed confirmed revenue, spend/expense, ROI, attribution source facts; unprofitable campaigns named with `Unprofitable` badge; from U6/U7 recorded-fact query port); listings/offers summary; `SalesTable` rows with amount/currency, state, `DeliveryPending`/Delivered/DeliveryExhausted etc plus delivery/download state (`expiresAt = issued + 7 days`, `downloadCount`/`maxDownloads=5`, state Issued/Downloaded/Exhausted/Expired/Revoked from U6 delivery query port — U6 enforces 7-day expiry and 5-download max); `RefundAction` (Client dialog: sale id, amount ≤ remaining, reason; calls `/api/console/refunds`; shows Requested/Processing/Succeeded/Failed and manual resolve/check buttons where applicable); commission import totals (confirmed separate from estimate); `ContentDealsTable` rows showing title/clientRef, deliverables list with per-deliverable approval state, deal state (Draft/Active/DeliverablesSubmitted/Approved/Paid/Completed/Cancelled), owner-confirmed payment flag + timestamp, amount/currency (read-only U6 query port; no automated invoice); privacy/retention link; no customer PII beyond masked/minimized ref.
- `LearningPanel` (U7 conditional; absent stated state): last analysis weekKey/state; `NotEnoughData` → "not enough data"; weakest gate/patternSummary/pattern; `PlaybookList` (active/retired with confidence/evidence); `ExperimentList` (status, result, target); `OwnerQuestionCard` with labelled textarea (1–500 chars, counter, Submit disabled invalid) → `/api/console/learning/answer`; `RunWeeklyAnalysisButton` (Client → `/api/console/learning/run`); no answer ever in list/log echoes.
- `ActivityPanel` → bounded U1 audit lines, empty state.
- `RunNowControl` (Client): opens `PreOperationConfirmPanel` for `kind: 'run'` first; on confirmed `authorizationRef` posts `/api/console/run` with that authorizationRef; disabled while in-flight/paused; shows plain start/refusal/status. `StudioHeader` uses the same pre-confirmed RunNowControl flow.
- View data: `ProjectView` with independent section results so one failed section shows banner + others render; all IDs/props safe; no raw secrets/PII.

### W5 Content studio (`/console/projects/[projectId]/studio`)

`StudioPage` (Server) → `ConsoleShell` → `H1 Content studio`
- `StudioHeader`: project name, `RunNowControl` (opens `PreOperationConfirmPanel` for `kind: 'run'` first, then posts `/api/console/run` with confirmed authorizationRef), status banner.
- `StudioGrid` (`3-column` >1180px, 2-column 760–1180px, 1-column <760px — matches the mockups responsive table):
  - `StudioCard` per U4 item (reel/carousel/single image): `MediaPreview` (image thumb/reel frame placeholder from unit preview; inline SVG/alt text; `role="img"` with format label), `FormatLine` ("Reel · 30s" / "Carousel · 5 slides" / "Image"), objective/campaign tag, `RenderStatus` (queued/rendering progress, rendered, failed plain reason, timeout, retry), `QualityBadge` (evaluation pass/refusal label), actions: `OpenApprovalLink` (navigates `/console/approvals?item=<reviewItemId>` when submitted; never approve), `RetryRenderButton` (Client: opens `PreOperationConfirmPanel` preview/confirm for render, then → `/api/console/studio/retry` with confirmed authorizationRef, local fallback; disabled busy), `SubmitForReviewButton` when rendered but not submitted (Client → `/api/console/studio/open` → U4 submitForReview, then open link). Run now also opens `PreOperationConfirmPanel` first.
- Empty state "No drafts yet — run now to produce the first set."; render-failed state with plain reason + Retry; loading skeleton; error banner.
- View data: `StudioView` `{ projectId, items: StudioItemView[], lastRunStatus?, canRun, banners }` from U4 content plans/items/render job/quality; U2 job/progress; no media bytes/log secrets.

### W6 Business Brain (`/console/projects/[projectId]/brain`)

`BrainPage` (Server) → `ConsoleShell` → `H1 It knows the business.`
- `BrainHero`: crimson radial/orb + 3 rings + scanline, `aria-hidden="true"`, decorative only (reduced motion off).
- `SignalsGrid`: four `SignalCard`s (Market, Content, Offer, Budget) with inputs, `7-day window`, formula text, values; unmeasured shows "not enough data" not invented number; source unit label.
- `MemoryPanel`: `PlaybookPattern[]` with evidence rows/source/confidence/retired badge; `NicheRuleCard` current niche + "changes require approval"; `AffiliateFirstRuleCard`; no secrets.
- `BrainConversation` (Client):
  - `AskForm` labelled "Ask the Brain", maxLength 1000, disabled blank/sending; POST `/api/console/brain/ask` `{projectId, question}`; loading state; response renderer:
    - `AnswerBlock` with provider/model label optionally, structured answer text safe escaped; distinguishes `fact` (with source link/number citations), `estimate` (assumptions/range), `hypothesis` (label), `creative suggestion` (label); `SourcesList` links; refused response (422 UNGROUNDED_ANSWER) shows plain Banner with retry/new question; never render unverified claims as fact.
    - Conversation history in component state bounded to session page (not persisted by U8; U3 may store DecisionRecord).
- `LastDecisionCard`: objective, hypothesis, evidence, expected, actual, evaluation, next; `PreparePlanChangeButton` (Client) → `/api/console/brain/plan-change` → one U7 PlanChange/ReviewItem, success link to Approvals; disabled/plain state when no proposedChange/active plan/owner question/attempts exhausted.
- `BrainEmptyState`: no research/strategy → `ResearchNicheButton` (Client: opens `PreOperationConfirmPanel` for research, then POST `/api/console/brain/research` `{ projectId, niche? }` → U3 `runResearch`, defaulting to project niche; shows report/strategy/droppedClaims/searchCalls and plain refusal) and Run now (also pre-confirmed); loading skeleton; error banner per section.
- View data: `BrainView` `{ reports, strategy, decisions (latest + history), playbook, signals, budget, latestDecision, canPreparePlanChange, banners }` through U3/U7/U2 queries.

### W7 Settings (`/console/settings`)

`SettingsPage` (Server) → `ConsoleShell` → `H1 Settings`
- Independent `SettingsSection` panels with Suspense/error per section:
  1. `AutonomyControl` (Client): radio/segmented `Advisory|Assisted|Autonomous` with inline effect descriptions and "Public actions still require your approval" note; Save button disabled while busy/dirty; POST `/api/console/settings` `{projectId, autonomyMode}` (per-project or default scope as U1 supports; if no project, explain); save-in-progress; save-failed keeps previous value with named field/plain reason; success live announcement.
  2. `CapsControls` (Server display + Client forms): portfolio lifetime spent/remaining/cap (default ₹500) progress; per-project daily spent/remaining/cap (default ₹10) with reset `00:00 IST`; `CapChoices` when cap reached: `Wait` info, `Authorize one operation` form (project, operationRef, estimateMinor, note) → POST `/api/console/caps/overcap`; `Raise cap` form (newLimitMinor, note) → POST `/api/console/caps/raise`; `PendingOverCapList` read-only rows showing owner, amount, reason, time and state (`Active`/`Consumed`/`Expired`) — no approve/deny buttons (C14 single-use authorization is minted directly with no review item and no revoke command); raise is only way to change cap and is audited.
  3. `ProvidersControls` (Client/Server): groups model, video, image/design, search, renderer; current provider + quality evaluation + expected cost/benefit; `SwitchProviderForm` shows evaluation dialog/panel before apply (select provider, evaluation summary, confirm) → POST `/api/console/providers/switch`; refusal keeps previous value with plain reason; never suggests cheaper/inferior provider; quality evaluation result visible.
  4. `SecurityPanel`: owner identity (email/name), session duration 30-day statement, rate limit 5 failed attempts/min statement, audit log summary/link; no secret display.
  5. `InstagramSettings`: per-project rows handle/state/expiry/Reconnect button (Client → `/api/console/instagram/connect`) and Disconnect button (Client with `ConfirmAction` → `/api/console/instagram/disconnect`, token destroyed, queue/history untouched, audited); reconnect states; token masked/never shown.
  6. `DataControls` (Client form): export format radio `json|csv` → POST `/api/console/data/requests` or GET `/api/export` download; deletion request with confirmation input/confirm dialog → POST; retention rule per data type explained; status running/complete/refused; audit reference; never displays customer PII in logs/UI beyond owning unit policy.
- View data: `SettingsView` `{ owner, projects, autonomy, caps: {portfolio, projects[]}, pendingOverCap:[{authorizationId,owner,amountMinor,reason,createdAt,state}], providers: {groups, evaluations}, security, instagram[], data: {retentionPolicies, recentRequests}, banners }` from U1/U2/U5/U6; no U9/health data and no secrets.

### W8 Pre-operation confirmation (`PreOperationConfirmPanel`, Client; used by Project/Studio/Brain/Settings)

- Props: `{ open, onOpenChange, projectId, operation: { kind: 'run'|'research'|'render', targetId?, operationRef, label }, onConfirmed: (authorizationRef) => Promise<void> }`.
- State: `{ step: 'loading'|'ready'|'confirming'|'confirmed'|'refused'|'cancelled', preview?: {provider, estimatedCostMinor, expectedBenefit, qualityEvaluation, withinCap, capImpact}, error?, authorizationRef? }`.
- Behaviour: on open calls `POST /api/console/operations/preview` → U2 `previewOperation`; shows provider, formatted estimated cost, expected benefit, quality evaluation result and cap impact; if cap reached shows the three cap choices (Wait / authorize one over-cap / raise cap) instead of Proceed. **Proceed** calls `POST /api/console/operations/confirm` → U2 `confirmOperation` (audits `OPERATION_CONFIRMED`, returns single-use `authorizationRef` bound to operationRef + estimate, default cap unchanged) then calls `onConfirmed(authorizationRef)`; **Cancel** closes with no spend. Stale estimate/cap refusal shows plain message and refreshes preview; never automatically downgrades provider; focus trap/Escape/focus return like ModalDialog; busy disables both buttons; no secrets/PII in DOM/logs.

## Form validation rules (client + server authoritative)

| Form | Fields / rules | Error / state behaviour |
|---|---|---|
| Create project | name required trimmed 1–100; niche required 1–200 (Mode A) or selected proposal; businessModel enum required; Mode B connect either valid account fields or explicit connect-later; optional connect token non-empty when connecting | Field-named inline errors (`aria-describedby`), values kept; submit disabled while creating; server error mapped; focus returns to first invalid field; Escape/close preserves values until closed then discarded (no storage). |
| Approve / Reject / Edit approval | approve exact `itemId/version/contentHash`; scheduledAt optional valid ISO future date; reject reason trimmed 1–500; edit fields follow kind preview rules (caption ≤2200 for content, disclosure null/non-empty, link `/go|/buy`, text ≤5000 for DM, price integer ≥0) | Reject disabled when reason empty; busy disables; stale item shows plain refresh banner; success updates card; no optimistic removal without server confirmation. |
| Ask Brain | question trimmed 1–1000 | Button disabled blank/sending; refused/ungrounded answer shows plain message, retains question for edit. |
| Prepare plan change | no input beyond project + latest decision; server enforces one active plan/attempts/owner question | Disabled or plain explanation when not allowed; success shows ReviewItem waiting link; never marks approved. |
| Owner answer | text trimmed 1–500 with character count | Submit disabled blank/>500; error names field; answer never echoed in list/log/toasts. |
| Refund | sale selected; amountMinor integer ≥1 and ≤ remaining; reason trimmed 1–500; confirm dialog | Inline field errors; Processing/Succeeded/Failed timeline; manual resolve requires explicit confirm; no auto-retry. |
| Caps raise / overcap | newLimitMinor integer ≥0 (within allowed U2 cap max), note 1–500; operationRef 1–200, estimateMinor integer ≥1, note 1–200 | Field errors; success updates caps/list; audit reference shown; failure keeps previous values; pending over-cap list is read-only status (no approve/deny). |
| Pre-operation confirmation | preview operationRef/kind from owning unit; Proceed calls confirm with same operationRef/estimateMinor and note; Cancel no call | Proceed disabled while preview/confirm loading or cap reached (cap choices shown); stale estimate error keeps inputs and refreshes preview; no spend on preview/cancel; audit shown on success. |
| Research niche | niche optional; defaults to project niche (trimmed 1–200) | Validation error named; confirmation panel first; refusal/report shown plain. |
| Provider switch | provider per capability from allowed list; confirm after evaluation | Evaluation shown; switch disabled until loaded; refusal keeps previous and shows reason. |
| Instagram connect/reconnect | credential field required for connect; reconnect no input | Token cleared after submit; field errors plain; status states; never render token in DOM after typing/submit. |
| Data export/delete | export format enum required (`json|csv`); deletion requires checkbox/typed confirmation `DELETE` | Confirm dialog for deletion; status running/complete/refused; plain retention explanation. |

## API integration map

| Screen/action | Console BFF route | Owning unit command/query |
|---|---|---|
| Portfolio read; project read; approvals read; studio read; brain read; settings read | Server view builders in `src/foundation/console/*` (no HTTP needed) | U1 `projectRepo.list/get`, lifecycle/settings/audit; U2 `readCaps`, budget/provider status; U3 reports/strategy/decisions; U4 queue/content/render/evaluation; U5 connection/insights; U6 sales/refunds/listings/commissions/privacy; U7 metrics/analyses/playbook/experiments/ops |
| Create project | `POST /api/console/projects` (single canonical call: create + optional connect + optional first run; response warnings) | U1 `projectRepo.create`; optional U5 `connect`; optional U2 `runOnce('manual')` |
| Pause/Resume | `POST /api/console/projects/[projectId]/lifecycle` | U1 `projectRepo.setLifecycle` with U4 hooks |
| Save settings/autonomy | `POST /api/console/settings` | U1 `projectRepo.updateSettings` + additive `setAutonomyMode` |
| Pre-operation preview / confirm | `POST /api/console/operations/preview`, `.../confirm` | additive U2 `previewOperation`, `confirmOperation` (audit `OPERATION_CONFIRMED`, single-use authorizationRef, cap unchanged) |
| Run now | `POST /api/console/run` | U2 `runOnce('manual')` with confirmed authorizationRef |
| Research niche | `POST /api/console/brain/research` | U3 `runResearch(db, projectId, { niche })` defaulting to project niche |
| Approvals approve/edit/reject | `POST /api/console/decide` | U4 `approveItem`/`editReviewItem`/`rejectItem` |
| Refund / resolve | `POST /api/console/refunds`, `.../[refundId]/resolve` | U4 `authorizeRefund` + U6 `executeRefund`/`resolveUncertainRefund` |
| Raise cap / over-cap | `POST /api/console/caps/raise`, `.../overcap` | U2 `setPortfolioCap`, `authorizeOverCap` (list read-only; no approve/deny) |
| Switch provider | `POST /api/console/providers/switch` | U2 provider config/quality evaluation |
| Instagram connect/reconnect/disconnect | `POST /api/console/instagram/connect`, `.../disconnect` | U5 connection service `connect`/`reconnect`/`disconnect` |
| Ask Brain / prepare plan change | `POST /api/console/brain/ask`, `.../plan-change` | U3 `askBrain`; U7 `proposePlanChange` |
| Learning answer/run | `POST /api/console/learning/answer`, `.../run` | U7 `recordOwnerAnswer`, owner `runWeeklyAnalysis` |
| Studio retry/submit | `POST /api/console/studio/retry`, `.../open` | U4 render retry (local fallback) / `submitForReview` |
| Data export/delete | `POST /api/console/data/requests`, existing `GET /api/export` | U6 privacy request/retention policy; U1 export route |

Error handling at the BFF: owner session + origin check first (401/403 before body/DB), strict Zod (400 INVALID_INPUT), project ownership (404 NOT_FOUND), owning-unit coded refusals mapped to plain messages with HTTP status (never stack/secret/PII), logs closed fields only (route/action/errorCode/projectId, never payload/token/question/answer/customer data). No provider or external network call from browser; only server-side unit commands call providers behind existing runtime stubs in tests.

## Playwright and verification hooks

- Add `data-testid` attributes to interactive/dynamic elements (e.g., `project-row-<id>`, `approval-card-<id>`, `approve-<id>`, `edit-<id>`, `reject-<id>`, `create-project-open`, `create-project-name`, `create-project-niche`, `create-project-model-<value>`, `create-project-submit`, `side-nav`, `mobile-menu`, `brain-ask-input`, `brain-ask-submit`, `owner-question-answer`, `owner-question-submit`, `cap-raise-form`, `cap-overcap-form`, `provider-switch-form`, `instagram-reconnect-<id>`, `data-export-submit`, `data-delete-request`, `weakest-gate`, `revenue-chart`, `performance-donut`, `toast-region`).
- New Playwright specs `tests/e2e/console-*.spec.ts` (portfolio/create, approvals, project/studio/brain, settings/accessibility) included in `npm run test:e2e`; every console screen scanned with axe (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) expecting zero violations; keyboard path and focus trap checks; reduced-motion/media emulation pass; 200% zoom and mobile/laptop viewport checks; no external request assertions; no secret/PII in DOM/screenshot/console log; existing legacy e2e specs (`screens.spec.ts`, `dashboard*.spec.ts`, etc.) remain green and untouched.
- Component/unit tests for view builders, form validation, formatting, state rendering and BFF route delegation (owner/session/CSRF/Zod/project isolation) use Vitest/PGlite; no live provider calls; coverage floor unchanged.
