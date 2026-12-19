# Refined Mockups — Screens & Layouts

## Sources

- [rough] `ideation/rough-mockups/wireframes.md`, `ideation/rough-mockups/user-flow.md`, `ideation/rough-mockups/rough-mockups-questions.md`
- [stories] `inception/user-stories/stories.md` (US1–US9, AC IDs referenced per screen), `inception/user-stories/personas.md`
- [requirements] `inception/requirements-analysis/requirements.md` (FR1–FR9, NFR1–NFR7)
- [practices] `inception/practices-discovery/team-practices.md`
- [design answers] `inception/refined-mockups/refined-mockups-questions.md` (Q1–Q6 all answered A, summary confirmed)

## Evidence classification

- **Verified findings:** routes, tokens, primitives and layouts come from the actual codebase (`src/app/console/**`, `src/components/console/**`, `src/app/console/console.css`, `src/ui/tokens.css`, `/buy/[token]`, `/go/[token]`); stories and acceptance criteria are owner-approved; design answers Q1–Q6 were confirmed by the owner.
- **Estimates:** none; layouts are mid-to-high fidelity component-and-content specifications, not pixel-perfect comps.
- **Assumptions:** the existing console shell handles sidebar, breadcrumbs and mobile drawer (verified in `src/components/console/shell.tsx`); the buyer pages continue to use legacy `src/ui/tokens.css` tokens.
- **Recommendations:** new components and exact copy are proposals for the build; no new component library or external fonts/icons are introduced.
- **Unknowns:** final brand illustration assets (none required in version one; inline SVG only).

## Design decisions confirmed (Q1–Q6)

| Question | Decision |
|---|---|
| Q1 Surfaces | Project-scoped owner console screens mapped in US1.4 plus buyer `/buy/[token]` and new `/go` referral-code entry page; legacy `/queue`, `/activity`, `/weekly`, `/sales` are not redesigned (kept reachable where mapped). |
| Q2 Visual system | Console screens use existing charcoal/crimson console tokens + primitives (`console.css`, `components/console/primitives.tsx`); legacy buyer/sign-in pages use existing `src/ui/tokens.css` tokens + primitives (`src/ui/*.tsx`); no new component library. |
| Q3 Interaction patterns | Confirmation dialogs for Reject proposal, Publish Offer & Activate Checkout, Unpublish Offer & Disable Checkout and Retry delivery; inline expanding editor for proposal edits; inline card actions for Approve/Reject/Edit; progressive disclosure "Show more"; single suggestion slot with Accept/Skip. |
| Q4 States & feedback | Every screen specifies default, loading (Skeleton), empty (EmptyState), error (plain-language + retry), success and partial/unknown states; "not yet measured" for unavailable metrics; "unknown" for unknown spend, never 0/₹0; cap-reached banner exclusively on Dashboard; status via StatusBadge text + icon, never colour alone; aria-live announcements for async outcomes. |
| Q5 Responsive | Mobile-first single column `<768px` with drawer navigation and stacked Queue cards; tablet `768–1024px` condensed two-column where space permits; desktop `>1024px` persistent sidebar (248px) + content up to 1440px; all interactive controls across console and buyer pages ≥44×44 px. |
| Q6 Accessibility | WCAG 2.1 AA across all owner console screens and both buyer-facing pages (`/go`, `/buy/[token]`); verified with existing Playwright + axe scans including both buyer pages; no third-party formal audit in version one. |

## Surface-to-route map (from US1.4, verified against codebase)

| Surface | Route | Component base | New components |
|---|---|---|---|
| Sign-in | `/signin` | Legacy `SigninForm` (`src/app/signin/page.tsx`) | none (no sign-up path) |
| Queue (landing) | `/console/approvals` | Console shell + `screens.tsx` approvals, ReviewDesk | SetupChecklistCard, RequestDraftButton, PermissionRequestCard, ProposalEditPanel, RejectProposalDialog, PublishFailureCard |
| Dashboard | `/console/projects/[projectId]` | Console project view + `KpiCard`, `Panel` | CapReachedBanner (sole host), SetupProgress |
| Research & Offer | `/console/projects/[projectId]/brain` | Console Brain view | OfferDecisionCard (Accept / Propose another), PublishOfferDialog, UnpublishOfferDialog |
| Published & Metrics | `/console/projects/[projectId]/studio` | Console studio + learning metrics | MetricsCard, SuggestionSlot (Accept/Skip, evidence), VerdictPanel, EvidenceConfirmationPanel, DeliveryFailureAlert, DeliveryPendingRow |
| Playbook | `/console/projects/[projectId]/brain` (read-only playbook/learning view) | Console Brain learning view | PlaybookEntry (read-only), NextExperimentEntry |
| Settings | `/console/settings` | Console settings view | PermissionModeForm |
| Product-file upload/approval | `/console/projects/[projectId]/studio` | Console studio file area | ProductFileVersionPanel |
| Buyer product page | `/buy/[token]` | Legacy buyer page + `src/ui` primitives | ReferralAttributionNote, DeliveryReadyState, DeliveryFailedState |
| Referral entry | `/go` (new) | Legacy `src/ui` tokens + primitives | ReferralEntryForm |
| Referral click-out redirect | `/go/[token]` (existing) | Existing redirect handler | none (no UI, records click-out only) |

## Global shell

- **Owner console** (`/console/**`): `ConsoleShell` with 248px sidebar (brand, nav, project context), breadcrumbs, mobile drawer with focus trap, skip link. Console screens are charcoal `--bg: #080708`, panels `--panel: #141113`, hairlines `--line: #2b2024`, text `--text: #f3eded`, accent `--crimson: #ff2e4d`, positive `--green: #5fe0a0`; Cormorant Garamond for headings only, Inter for body and controls, tabular numerals for metrics.
- **Legacy owner sign-in and buyer pages** (`/signin`, `/buy/[token]`, `/go`): existing `src/ui/tokens.css` shell and primitives (`Button`, `Banner`, `Empty`, `Field`), dark background `--bg: #0f1115`, surface `#171a21`, accent `#22c55e`, system font, 44px tap targets.
- **Status language:** status is always a text label plus icon (`StatusBadge` on console; plain text + text label on legacy pages) — never colour alone. Async outcomes are announced through an `aria-live="polite"` status region (errors use `role="alert"`).

---

## Screen 1 — Owner sign-in (`/signin`)

- **Stories:** US1.1 (AC1.1.1–AC1.1.6), US1.4 (AC1.4.4).
- **Layout (existing legacy token set):**

```
+--------------------------------------------------------------+
| [header]  AI Founder                                         |
+--------------------------------------------------------------+
|   Sign in to your owner account                              |
|   Email      [_____________________________________]         |
|   Password   [_____________________________________]         |
|   [ Sign in ]                                                |
|   (plain-language error line on failure)                     |
|   First-run? Finish setup on Queue after sign-in (no sign-up |
|   link or second-account path exists)                        |
+--------------------------------------------------------------+
```

- **Components:** existing sign-in form `SignInForm` (`src/app/signin/signin-form.tsx`: `Field` label "Email", `Field` label "Password", `Button` "Sign in", single error line), not a passkey field.
- **States:** default; loading ("Signing in…", button disabled); error (plain-language single error line, fields retained); empty (no connected accounts — point to first-run setup on Queue, no sign-up path).
- **Accessibility:** `h1` "Sign in"; landmarks header/main/footer; first input (Email) is the keyboard entry point; labels above fields; visible focus; error announced with `role="alert"`.
- **Notes:** single owner account only; no "Create account" link/route (AC1.1.6). The owner app sign-in target after successful sign-in is `/console/approvals` (Queue per US1.1/AC1.1.1–AC1.1.3); this is a deliberate change from the legacy form's default `/queue` return target, while `/queue` itself remains reachable per team practices.

## Screen 2 — Queue (landing, `/console/approvals`)

- **Stories:** US1.1 (landing), US1.4 (setup card/gate), US3.2–US3.4 (proposal states, edit, reject), US4.1 (approve), US4.2–US4.4 (permission cards, Request Draft), US5.1 (publish failures/retry).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell: sidebar nav + breadcrumbs + skip link                |
+--------------------------------------------------------------------+
| h1 Content queue                          [Filter: Pending v]      |
| [First-run SetupChecklistCard — 4 ordered steps, done/pending,     |
|  where each connects; only when first-run and setup incomplete]    |
| [PermissionRequestCard(s) — Ask Every Time: action, scope,         |
|  [Approve once] [Deny] — paused until decided, 24h expiry]         |
|                                                                    |
| +----------------------------------+ +----------------------------+ |
| | Proposal card #1                 | | Proposal card #2           | |
| | StatusBadge: Pending (text+icon) | | StatusBadge: Pending       | |
| | Type: Static image / Carousel /  | |                            | |
| |       Simple silent reel         | |                            | |
| | Preview (thumbnails / slides)    | |                            | |
| | AI reasoning (one sentence)      | |                            | |
| | Caption (truncated + Show more)  | |                            | |
| | [Approve] [Reject] [Edit]        | |                            | |
| +----------------------------------+ +----------------------------+ |
| [RequestDraftButton: "Request a draft"]  (disabled if <3/week cap  |
|  or permission blocks; shows plain reason)                         |
| [EmptyState: "No proposals yet" + how drafts arrive]               |
| [Skeleton cards while loading]                                     |
+--------------------------------------------------------------------+
```

- **Card states and filters:** `Pending`, `Approved` (not yet published), `Publishing`, `Published`, `Rejected`, `Publish failed` (plain reason + `Retry`). The three filters are Pending / Approved / Rejected: **Pending** shows `Pending`; **Approved** shows `Approved`, `Publishing`, `Published` and `Publish failed` cards (post-approval lifecycle statuses stay visible under Approved); **Rejected** shows `Rejected`. Approved-unpublished cards show Edit; `Pending`/`Rejected` show Edit; `Publishing`/`Published`/`Publish failed` do not (content changes after approval follow US3.3 edit flow and invalidate approval).
- **Reject flow (dialog):** "Reject this proposal? It will not be published. You can edit it later from the Rejected list. Reason (optional) [ ] [Cancel] [Reject proposal]" — focus trap, Escape cancels, focus returns to Reject button; item moves to Rejected with optional reason.
- **Edit flow (inline expanding editor):** opens inside the card with fields Caption (textarea), Media selection + ordering, Price note; [Save and resubmit] [Cancel]. Saving re-runs self-evaluation: pass → Pending (fresh approval required); fail → stays/returns under Rejected with failed checks visible and editable; editing an Approved-unpublished item invalidates prior approval immediately.
- **Request Draft:** button in Queue header; on success a draft enters self-evaluation and appears as Pending; at 3 new proposals in rolling 7 days, refused with plain reason.
- **States:** first-run (setup card; no proposals until setup, permissions/caps saved and offer accepted); empty; loading; success (status update announced via aria-live); error (publish blocked — plain reason + Retry; self-evaluation refusal shown on card and not queued); partial (long captions truncate with "Show more"); permission-paused (PermissionRequestCard with countdown/expiry).
- **Accessibility:** `h1` "Content queue"; keyboard entry = skip-to-content then first card Approve; all card actions labelled; dialog focus trap; status text+icon; aria-live for outcomes.

## Screen 3 — Dashboard (`/console/projects/[projectId]`)

- **Stories:** US1.4 (setup progress), US7.2 (30-day window), US8.1 (caps display, banner exclusive host), US9.1 (daily cycle status).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell                                                       |
+--------------------------------------------------------------------+
| h1 Loop status                          [First-run setup step n/4] |
| [CapReachedBanner — SOLE HOST of cap-reached state]                |
|   daily: "Daily model cap (₹10/day) reached — loop paused until    |
|           tomorrow (resets at midnight IST)."                      |
|   lifetime: "Lifetime model cap (₹500) reached — the loop stops;   |
|           this cap never resets and cannot be raised."             |
| +----------------+ +----------------+ +-------------------------+  |
| | KpiCard Stage  | | KpiCard Next   | | KpiCard Spend today     |  |
| | Research→Offer | | action [Go to  | | ₹__ / ₹10 (bar + text)  |  |
| | →...           | | Queue]         | | Lifetime ₹__ / ₹500     |  |
| +----------------+ +----------------+ +-------------------------+  |
| 30-day window: day 0 of 30 (starts at first published post)         |
| Recent activity list (published, measured, suggested change)       |
+--------------------------------------------------------------------+
```

- **States:** empty (no accounts yet → ordered setup steps + what you need before go-live, also on Settings); loading (Skeleton kpi/card); success; error (disconnected account banner with plain reason + Reconnect link to Settings); partial (unknown spend shows "unknown", never ₹0; cap progress has text equivalent). Daily/lifetime cap reached only shown here — no duplicate banner on Queue/Settings/other screens (AC8.1.7).
- **Accessibility:** `h1` "Loop status"; progress bars include text value and label; headings in order.

## Screen 4 — Research & Offer (`/console/projects/[projectId]/brain`)

- **Stories:** US2.1 (research with citations), US2.2 (offer accept/propose another, publish/unpublish), US2.3 (approved file gate shown).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell — active nav: Brain                                   |
+--------------------------------------------------------------------+
| h1 Research & Offer                                                |
| Niche: Hindi/Hinglish Instagram selling (owner-confirmed)          |
| +----------------------------------------------------------------+ |
| | OfferDecisionCard                                              | |
| | Offer title / format: PDF guide or template                    | |
| | Price: ₹___ (₹99–₹149 band)  Buyer: creators & aspiring founders| |
| | Reasoning + cited sources (source links, dates, [opens safely]) | |
| | StatusBadge: Offer Unpublished / Published                     | |
| | [Accept offer]  [Propose another]                              | |
| | Offer details approved?  [Publish Offer & Activate Checkout]   | |
| |   (enabled only when offer accepted + approved file version;   | |
| |    shows precondition checklist; opens confirmation dialog)    | |
| | [Unpublish Offer & Disable Checkout] (when Published; dialog)  | |
| +----------------------------------------------------------------+ |
| Demands — Competitors — Gaps (cited, dated; unknowns labelled)     |
| [Skeleton / EmptyState: "Run research first" / source error:      |
|  shows what loaded and what did not + Retry]                       |
+--------------------------------------------------------------------+
```

- **Interaction:** [Accept offer] records internal acceptance only (offer stays Unpublished; drafts may begin). [Propose another] replaces previous proposal and keeps nothing queued until accepted. `PublishOfferDialog` confirms "Publish Offer & Activate Checkout" with explicit owner approval regardless of permission mode; requires accepted offer + approved product file version; transitions Unpublished → Published and activates checkout. `UnpublishOfferDialog` confirms "Unpublish Offer & Disable Checkout"; immediately removes pay CTA and blocks new purchases.
- **States:** empty (no research → run); loading; success; error (source fetch failed — partial display + Retry); partial (no fabricated numbers; unknowns labelled; offer missing approved file → publish unavailable with reason).
- **Accessibility:** `h1` "Research & Offer"; descriptive source links; dialog focus trap; status text.

## Screen 5 — Published & Metrics (`/console/projects/[projectId]/studio`)

- **Stories:** US5.2 (metrics/not yet measured), US5.4 (idempotent publish/payment state), US6.3 (delivery), US6.4 (evidence confirmation), US7.1 (single suggestion slot), US7.2 (30-day verdict), US7.3 (playbook feed), US8.1 (spend/cap reference not banner).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell — active nav: Studio                                  |
+--------------------------------------------------------------------+
| h1 Published & Metrics                                             |
| +----------------------------------------------------------------+ |
| | MetricsCard per published post: date/time, [View on Instagram] | |
| | Reach ___ · Saves ___ · Clicks ___ (own /go/[token] clicks)    | |
| | Sales ___   (unavailable → "not yet measured", never 0)        | |
| +----------------------------------------------------------------+ |
| [DeliveryFailureAlert: "Payment received — delivery failed"       |
|  [Retry delivery]  (confirmation dialog before retry)]             |
| Payment received: ₹___ on __ — offer ___  StatusBadge             |
| Delivery: [pending — Resend download link] / [recorded] / [failed] |
| EvidenceConfirmationPanel:                                         |
|  [ ] Payer is a stranger   [ ] Came through this Instagram loop    |
|  [Confirm stranger/loop evidence]  (negative → reason recorded)   |
| +----------------------------------------------------------------+ |
| | SuggestionSlot (single slot — never a second)                  | |
| |  "Try ___ because ___"                                         | |
| |  Evidence: source metrics + reasoning + expected outcome       | |
| |  [Accept] [Skip]                                               | |
| +----------------------------------------------------------------+ |
| | VerdictPanel (when 30-day deadline due; REUSES the same slot)  | |
| |  "30 days ended with no sale. Evidence: ... Suggested change: ...| |
| |  [Accept suggested change] [Decline]"                          | |
| +----------------------------------------------------------------+ |
| Playbook preview entries / link to Playbook                        |
+--------------------------------------------------------------------+
```

- **States:** empty ("Nothing published yet — first post starts the 30-day window"); loading Skeleton; success; error (metrics unavailable — last-updated time + Retry); partial ("not yet measured" values; delivery pending; evidence awaiting owner confirmation; verdict slot replaces suggestion); failure alert only on this screen.
- **Accessibility:** `h1` "Published & Metrics"; numbers labelled with units; checkboxes have visible labels; dialog focus; status text+icon.

## Screen 6 — Playbook (`/console/projects/[projectId]/brain`, read-only learning view)

- **Stories:** US7.1 (recorded Accept/Skip decision with evidence), US7.3 (playbook entries + first-rupee evidence), US6.4 (evidence status displayed).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell — active nav: Brain (Learning / Playbook view)        |
+--------------------------------------------------------------------+
| h1 Playbook                                                        |
| What we learned — Decisions with evidence — Next experiment        |
| - 2026-__: decision ___ because (evidence: source / metric)        |
| First-rupee evidence                                               |
| - Payment record: ₹___ on __ for offer ___  [recorded/pending]     |
| - Delivery confirmation: [pending / recorded: downloaded __]       |
| - Owner stranger/loop confirmation: [pending / confirmed by ___]   |
| - Timing: payment + delivery within 30 days of first post [yes/no] |
| Next experiment: ...                                               |
+--------------------------------------------------------------------+
```

- **States:** empty ("Nothing recorded yet"); loading; success; error; partial (long entries collapse with "Show more"). Read-only — no Accept/Skip controls here (actions live on Published & Metrics).
- **Accessibility:** `h1` "Playbook"; headings in order; keyboard entry to first entry.

## Screen 7 — Settings (`/console/settings`)

- **Stories:** US1.2 (Instagram connect/reconnect, permissions incl. insights), US1.3 (model/Razorpay connections), US1.4 (ordered setup steps), US4.2 (permission modes), US8.1 (caps progress reference only, never cap banner).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell — active nav: Settings                                |
+--------------------------------------------------------------------+
| h1 Settings                                                        |
| PermissionModeForm (internal actions only):                        |
|  ( ) No Permission            AI does nothing until you start it   |
|  ( ) Ask Every Time           AI asks before each internal step    |
|  ( ) Allow Once               one named internal action only      |
|  ( ) Allow Automatically      internal steps run within the caps   |
|  Helper: "Public actions (post, offer, checkout, sell) ALWAYS need |
|  your approval. No permission mode changes that."                 |
| Cost caps: ₹10/day — ₹500 lifetime (read-only progress)            |
| Connections: Instagram [Connect/Reconnect]  Model API [Connect]    |
|              Razorpay [Connect]                                    |
| Instagram insights permission: connected / missing — setup fails   |
| clearly if instagram_business_manage_insights is unavailable       |
| [Save]                                                             |
+--------------------------------------------------------------------+
```

- **States:** default; loading; success toast/status; error (field-level plain error); connections empty (ordered setup checklist); disconnected (Reconnect action); "unknown" spend never ₹0. No cap-reached banner here (Dashboard sole host).
- **Accessibility:** `h1` "Settings"; fieldsets/legends for radio group and connection groups; helper text explains each mode; 44×44 controls.

## Screen 8 — Product-file upload/approval (Studio file area, `/console/projects/[projectId]/studio`)

- **Stories:** US2.3 (AC2.3.1–AC2.3.5), US2.2 (publish precondition).
- **Layout:**

```
+--------------------------------------------------------------------+
| ConsoleShell — Studio > Product file                               |
+--------------------------------------------------------------------+
| h1 Product file                                                    |
| ProductFileVersionPanel:                                           |
|  Current approved version: v__ (approved __)  StatusBadge: Approved|
|  [Upload new version]  [Approve version]                           |
|  Version history: v3 pending · v2 approved · v1 superseded         |
|  "Checkout and delivery grants reference the approved version."    |
|  When no approved version: "No approved file — checkout inactive;  |
|  buyer page shows coming soon."                                    |
+--------------------------------------------------------------------+
```

- **States:** empty (no file yet → upload prompt); uploading/loading; success (version stored privately, approval recorded); error (plain field error/file unreadable); partial/versioned (new approval supersedes for new checkouts/grants; existing grants keep their referenced version).
- **Accessibility:** labels on file controls; version list as table/list with headers; status text.

## Screen 9 — Buyer product page (`/buy/[token]`)

- **Stories:** US2.3 (checkout gating), US2.2 (Published/Unpublished), US6.1 (product page states, no pay CTA unless Published + approved file), US6.2 (payment states), US6.3 (delivery ready/failed/pending), US5.3 (referral attribution note).
- **Layout:**

```
+--------------------------------------------------------------------+
| [header: offer name]                                               |
+--------------------------------------------------------------------+
| h1 <Offer title — Hinglish PDF guide>                              |
| What you get — Price ₹___ — Delivery promise                       |
| [ Pay ₹___ with Razorpay ]   (ONLY when Published AND approved     |
|   product file version exists; otherwise single "coming soon")     |
| ReferralAttributionNote: "From post code ___" (when valid code)    |
| After payment: on-page success state                               |
|  - delivery ready: "Payment received — thank you.                 |
|    [Download your PDF/template]"                                   |
|  - delivery failed: "Payment received. Your download link could    |
|    not be prepared. The owner has been notified. [Retry]"          |
|  - payment failed/cancelled: plain message + Retry, nothing paid   |
| Support / FAQ (plain language)                                     |
+--------------------------------------------------------------------+
```

- **States:** default; paying (loading, button disabled); success + delivery ready; payment succeeded + delivery failed; payment failed/cancelled; Unpublished/missing approved file → single "coming soon" page, no pay CTA, no 404 alternative; delivery confirmation recorded only when buyer opens/downloads.
- **Accessibility:** `h1` offer title; landmarks header/main/footer; keyboard entry = Pay button (or first focusable on coming-soon); focus visible; text labels for price/action; accessible plain-language errors; 44×44 controls; responsive mobile.

## Screen 10 — Referral entry (`/go`, new buyer-facing page)

- **Stories:** US5.3 (AC5.3.1–AC5.3.6), US4.5/AC4.5.11–AC4.5.19 (accessibility incl. touch targets), US1.4 (route mapping: `/go` new page, `/go/[token]` separate existing click-out redirect).
- **Layout:**

```
+--------------------------------------------------------------------+
| [header: offer name]                                               |
+--------------------------------------------------------------------+
| h1 Enter your referral code                                        |
| "Each post has its own short code — enter it here to continue."    |
| Code: [ ____ ]   [ Continue to offer ]                             |
| Inline error (invalid/expired): "That code is not valid or has     |
| expired. Check the code in the post and try again."                |
| [Continue to offer] → validates code → proceeds to offer/checkout  |
|   (attribution token carried into Razorpay order + payment record) |
| Empty submit guidance: "No code entered. Enter the code from the   |
| post, or continue without a code — this purchase will not be       |
| counted toward any post."                                          |
| [Continue without a code] (distinct secondary control) → proceeds  |
|   with empty attribution; sale marked unattributed, not counted    |
+--------------------------------------------------------------------+
```

- **Missing-code interaction (explicit, testable for AC5.3.5):** submitting an empty code field does **not** proceed directly. It shows the guidance message "No code entered. Enter the code from the post, or continue without a code — this purchase will not be counted toward any post." below the field, keeps the code input and [Continue to offer] available for correction, and presents a distinct secondary control **[Continue without a code]** (`button`). Activating [Continue without a code] proceeds to the offer/checkout with attribution explicitly empty; the resulting payment/sale is recorded as **unattributed** and not counted against any post. Activating [Continue to offer] with an empty field repeats the guidance (no navigation).
- **Interaction:** buyer enters code from the post creative/caption; code is validated **before** checkout; valid → token carried into Razorpay order/payment record and attributed to that post; invalid/expired → clear error, attributed checkout prevented, buyer can correct the code. `/go` is **not** an automatic redirect.
- **States:** default; validating (loading, disabled); error invalid/expired; success navigates to offer/checkout; error-missing (guidance + [Continue without a code] distinct control as above); Unpublished offer → coming soon link state (offer visibility rules from `/buy/[token]`).
- **Accessibility:** keyboard reachable, visible focus, visible labels + screen-reader support, contrast 4.5:1 text / 3:1 controls, accessible plain-language error (and guidance associated with the input), responsive mobile, 44×44 touch targets. Both controls ([Continue to offer] and [Continue without a code]) are native buttons with visible labels ≥44×44 px.
- **`/go/[token]`:** existing click-out redirect route; separate responsibility from `/go`; records click-out activity only and redirects to destination; never creates sale/payment/revenue record without verified payment evidence.

## Responsive behaviour (Q5 answer A)

Owner labels: mobile `<768px`, tablet `768–1024px`, desktop `>1024px`. The existing stylesheets implement these exact media queries, and new components introduce **no new breakpoints**:

| Actual existing query | Screen group | Behaviour |
|---|---|---|
| Console `max-width: 1180px` | `/console/**` | KPI grid 2 columns; layout sidebar 200px; new `SetupProgress`, `MetricsCard`, `SuggestionSlot`, `VerdictPanel`, `EvidenceConfirmationPanel` inherit |
| Console `max-width: 1000px` | `/console/**` | `.console-grid-2` 1 column; offer/file/metrics panels stack |
| Console `max-width: 760px` | `/console/**` | layout single column, sidebar hidden, mobile menu shown, drawer focus-trapped, main padding 16px; Queue cards stack; controls ≥44×44 px |
| Console `max-width: 520px` | `/console/**` | KPI grid 1 column, main padding 12px; card actions stack |
| Legacy `.cards` `min-width: 820px` | `/signin`, `/go`, `/buy/[token]` | two-column card grid where present; below 820px single column; buyer/sign-in pages stay single-column readable measure; controls ≥44×44 px |

**Required touch-target fix:** the existing console CSS does not yet meet the 44×44 px rule everywhere — it has no `--tap` token, `.console-button` uses `min-width: 36px` and `.console-button-icon` (mobile menu button) is 36×36. The build must add `--tap: 44px` (or literals) to `console.css`, change `.console-button` `min-width` to 44px and `.console-button-icon` to `min-width: 44px; min-height: 44px`; new console controls use those 44px minimums. Legacy `src/ui/tokens.css` already defines `--tap: 44px` and `.btn` enforces it on both dimensions.

## Story-to-screen coverage summary

| Story | Primary screens |
|---|---|
| US1.1 Owner signs in to one owner account | Sign-in, Queue |
| US1.2 Instagram connection (basic, publish, insights) | Settings |
| US1.3 Model API + Razorpay secure connections | Settings |
| US1.4 Setup checklist and gate | Queue, Dashboard, Settings, Research & Offer; route map all screens |
| US1.5 Data minimisation, security, retention | No dedicated version-one UI screen; enforced at API/session/write boundaries and through the documented manual retention/erasure process; sign-in/session behaviour applies on all screens (copy only, no data-controls panel added in v1) |
| US2.1 Cited research | Research & Offer |
| US2.2 Offer accept/propose another + publish/unpublish, checkout activation | Research & Offer, Buyer product page |
| US2.3 Product file versioning and approval | Product-file upload/approval (Studio), Buyer product page |
| US3.1–US3.2 Drafting + self-evaluation | Queue (drafts/refusals/quality checks) |
| US3.3–US3.4 Edit and reject flows | Queue (edit panel, reject dialog, Rejected filter) |
| US4.1 Approval per item bound to version/hash | Queue |
| US4.2 Permission modes | Settings |
| US4.3 Ask Every Time permission cards | Queue |
| US4.4 Request Draft | Queue |
| US4.5 Accessibility + mobile approval | All screens incl. `/go`, `/buy/[token]` |
| US5.1 Publishing via Graph API with limits/errors | Queue (status, failure reason + Retry), Published & Metrics |
| US5.2 Per-post metrics with "not yet measured" | Published & Metrics |
| US5.3 Referral code attribution via `/go` | `/go`, Published & Metrics, buyer flow |
| US5.4 Idempotency, reconciliation, fail-closed | All async actions (status copy), Published & Metrics |
| US6.1 Public product page | Buyer product page |
| US6.2 Razorpay payment recorded as paid transaction only | Buyer product page, Published & Metrics |
| US6.3 Delivery link, pending/failed | Buyer product page, Published & Metrics |
| US6.4 Stranger/loop evidence inside 30 days | Published & Metrics, Playbook |
| US7.1 One suggestion slot with Accept/Skip + evidence | Published & Metrics |
| US7.2 30-day verdict | Published & Metrics, Dashboard window |
| US7.3 Playbook entries + evidence | Playbook, Published & Metrics preview |
| US8.1 Caps display + banner sole host | Dashboard (banner), Settings (progress) |
| US8.2 Ledger caps before provider calls | Dashboard (spend), Queue (refusal reasons) |
| US9.1 Daily 09:00 IST cycle | Dashboard (recent activity/window), Queue (new drafts/insights updates) |
