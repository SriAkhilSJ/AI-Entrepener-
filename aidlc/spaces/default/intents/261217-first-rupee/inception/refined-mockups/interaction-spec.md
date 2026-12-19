# Interaction Specification — 261217-first-rupee

## Sources

- [stories] `inception/user-stories/stories.md` (US1–US9, AC IDs)
- [requirements] `inception/requirements-analysis/requirements.md` (FR1–FR9, NFR1–NFR7)
- [mockups] `inception/refined-mockups/mockups.md`
- [design answers] `inception/refined-mockups/refined-mockups-questions.md`
- Component format: `.aidlc/knowledge/aidlc-design-agent/component-spec-template.md`

## Global interaction rules

1. **One primary action per screen** — Queue: Approve per card; Research & Offer: Accept offer / Propose another (publish is a separate explicit action); Published & Metrics: review suggestion (Accept/Skip) or confirm evidence; Settings: Save; buyer pages: Pay or Continue to offer.
2. **Confirmation dialogs** for Reject proposal, Publish Offer & Activate Checkout, Unpublish Offer & Disable Checkout, Retry delivery. All dialogs trap focus, close on Escape (cancel), and return focus to the invoking control.
3. **Inline expanding editor** for proposal edits (caption, media selection/order, price note); no separate page.
4. **Progressive disclosure** — long captions/playbook entries collapse with "Show more"; the suggestion slot shows evidence, source metrics, reasoning and expected outcome before Accept/Skip.
5. **Async feedback** — every mutation shows loading state on the invoking control (disabled while pending); successful outcomes are announced in an `aria-live="polite"` status region; errors use `role="alert"` with plain-language text and a recovery action where possible.
6. **Fail-closed copy** — when permission, cap, rule or state checks fail or are unreadable, the UI shows the plain reason and offers no action that could spend money or act externally.
7. **No fabricated values** — unavailable metrics show "not yet measured"; unknown spend shows "unknown"; never 0 or ₹0.
8. **Status never by colour alone** — `StatusBadge` text + icon/`console-dot`; legacy pages show text label.
9. **Touch targets** — every interactive control on console and buyer pages is at least 44×44 px; responsive behaviour per mockups Q5 and the exact existing stylesheet breakpoints in `design-system-mapping.md` §6. Required console CSS fix: add `--tap: 44px`, change `.console-button` `min-width` from 36px to 44px and `.console-button-icon` (mobile menu button) from 36×36 to 44×44 px.
10. **Reduced motion** — transitions are opacity/position only, respect `prefers-reduced-motion: reduce` (no essential information depends on motion).

---

## ProposalCard

| Field | Value |
|---|---|
| Component | ProposalCard |
| Description | Queue card for one content proposal with preview, reasoning and owner actions |
| Category | display + actions |

### States

| State | Description | Trigger |
|---|---|---|
| default | Shows type, preview, one-sentence reasoning, caption excerpt, StatusBadge (`Pending`/`Approved`/`Publishing`/`Published`/`Rejected`), actions | card render |
| hover | Subtle border emphasis | pointer over card |
| focus | `:focus-visible` crimson outline 2px, offset 2px | Tab / click |
| loading | Skeleton card | list loading |
| error | Plain-language publish failure reason + `Retry`; item stays unpublished | publish failure / API limit / expired container |
| empty | Replaced by Queue `EmptyState` | no proposals for filter |
| partial | Caption truncated with `Show more` | long caption |

**Queue filters:** Pending → `Pending`; Approved → `Approved`, `Publishing`, `Published`, `Publish failed`; Rejected → `Rejected`. Edit is offered for `Pending`, `Rejected` and `Approved` (not yet published); not for `Publishing`, `Published` or `Publish failed`.

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| proposal | object | yes | — | id, type, preview, caption, media, priceNote, status, version/hash, reasoning, publishFailure |
| onApprove | function | yes | — | Approves exact current version/hash (single-use authorization) |
| onReject | function | yes | — | Opens RejectProposalDialog |
| onEdit | function | yes | — | Opens inline ProposalEditPanel when editable (`Pending`, `Rejected`, `Approved` not yet published) |
| onRetry | function | no | — | Retry failed publish (reconciles uncertain outcome first; never blind republish) |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width stacked card; actions at bottom, ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Two-column grid when space permits |
| desktop (>1024px) | Existing console two-column card grid |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `article` with labelled heading; actions are native `button`s |
| Keyboard interaction | Tab to each action, Enter/Space activates; dialog flows trap focus |
| Label / aria-label | Visible action labels; StatusBadge text readable (`Pending`, etc.) |
| Contrast ratio | Console tokens: `--text` on `--panel` ≥ 4.5:1; controls ≥ 3:1 |
| Screen reader | Status change and action result announced via `aria-live="polite"`; error via `role="alert"` |
| Focus management | After Approve/Reject/Edit save, focus moves to card's status message; after cancel, returns to action button |

### Usage Example

```
<ProposalCard
  proposal={proposal}
  onApprove={approve}
  onReject={openRejectDialog}
  onEdit={openEditPanel}
  onRetry={retryPublish}
/>
```

---

## RejectProposalDialog

| Field | Value |
|---|---|
| Component | RejectProposalDialog |
| Description | Confirmation dialog to reject a Pending proposal with an optional reason |
| Category | feedback / input |

### States

| State | Description | Trigger |
|---|---|---|
| default | Title "Reject this proposal?", copy "It will not be published. You can edit it later from the Rejected list.", Reason (optional) textarea, [Cancel] [Reject proposal] | Reject clicked |
| loading | Reject proposal disabled with progress | submit |
| error | Plain field/server error + dialog stays open | save failure |
| success | Dialog closes; item shows `Rejected`; optional reason stored | save success |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| open | boolean | yes | false | Visibility |
| onCancel | function | yes | — | Escape or Cancel closes without change |
| onConfirm | function | yes | — | Submits `{ reason?: string }`; item moves to Rejected |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width bottom-sheet style dialog within viewport; buttons ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Centered modal, max-width ~480px |
| desktop (>1024px) | Centered modal, max-width ~480px |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `role="dialog" aria-modal="true" aria-labelledby aria-describedby` |
| Keyboard interaction | Focus trapped; Escape cancels; Tab/Shift+Tab cycle controls; Enter submits when focus on primary |
| Label / aria-label | Visible title, description and textarea label "Reason (optional)" |
| Contrast ratio | WCAG AA (4.5:1 text, 3:1 controls) |
| Screen reader | Dialog name and description announced; error announced via `role="alert"` |
| Focus management | Initial focus on Reason field; on close returns to the card's Reject button |

### Usage Example

```
<RejectProposalDialog open={open} onCancel={close} onConfirm={rejectProposal} />
```

---

## ProposalEditPanel

| Field | Value |
|---|---|
| Component | ProposalEditPanel |
| Description | Inline expanding editor for a proposal's caption, media selection/order and price note |
| Category | input |

### States

| State | Description | Trigger |
|---|---|---|
| default | Expanded inside card with Caption textarea, Media selection/order controls, Price note input, [Save and resubmit] [Cancel] | Edit clicked |
| loading | Save disabled with progress; self-evaluation indicator | save |
| error | Field-level plain errors; save failure keeps values | validation/server error |
| success pass | Item returns to `Pending`, old approval invalidated, fresh approval required; status announced | re-evaluation passes |
| success fail | Item stays/returns under `Rejected`, displays failed quality checks, remains editable | re-evaluation fails |
| unchanged | Cancel closes editor and leaves proposal unchanged | Cancel |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| proposal | object | yes | — | Current editable fields and version |
| onSave | function | yes | — | Saves edit, invalidates previous approval if Approved, triggers self-evaluation |
| onCancel | function | yes | — | Closes without change |
| failedChecks | string[] | no | — | Shown when self-evaluation fails |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width stacked fields; buttons stacked, ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Fields stack; actions inline |
| desktop (>1024px) | Expanded panel within card width |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `region` or `form` with labelled heading "Edit proposal"; fields native labelled controls |
| Keyboard interaction | Tab through fields/actions; Escape cancels; Enter does not submit from textarea unexpectedly |
| Label / aria-label | Visible labels for Caption, Media, Price note; failed checks list labelled |
| Contrast ratio | WCAG AA (4.5:1 text, 3:1 controls) |
| Screen reader | Save result and failed checks announced; failed checks as list |
| Focus management | Focus moves to first field on open; returns to Edit button on cancel; on save moves to card status |

### Usage Example

```
<ProposalEditPanel proposal={item} onSave={saveEdit} onCancel={close} failedChecks={checks} />
```

---

## PermissionRequestCard

| Field | Value |
|---|---|
| Component | PermissionRequestCard |
| Description | Queue card for an Ask Every Time internal-action request; action stays paused until decided |
| Category | feedback + actions |

### States

| State | Description | Trigger |
|---|---|---|
| default | Shows requested action, scope, timestamp and expiry countdown; [Approve once] [Deny]; action paused | Ask Every Time internal action requested |
| loading | Decision submit disabled | approve/deny |
| error | Plain error + retry | save failure |
| success | Card updates to approved-only-this-execution or cancelled; decision recorded (action, scope, decision, timestamp, outcome) | decision |
| expired | Request expires without running; expiry recorded and announced | 24 hours unanswered |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| request | object | yes | — | action, scope, createdAt, expiresAt, status |
| onApprove | function | yes | — | Authorizes only this specific execution |
| onDeny | function | yes | — | Cancels the action |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width card; buttons stacked ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Card in Queue grid |
| desktop (>1024px) | Card in Queue grid |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `region` labelled by action title; buttons native |
| Keyboard interaction | Tab/Enter/Space; focus order follows visual order |
| Label / aria-label | Visible action, scope, expiry; status text |
| Contrast ratio | WCAG AA |
| Screen reader | Decision and expiry announced via `aria-live="polite"` |
| Focus management | After decision, focus moves to updated status message in card |

### Usage Example

```
<PermissionRequestCard request={req} onApprove={approveOnce} onDeny={deny} />
```

---

## RequestDraftButton

| Field | Value |
|---|---|
| Component | RequestDraftButton |
| Description | Queue control to request a draft using the approved niche, offer and strategy |
| Category | input / action |

### States

| State | Description | Trigger |
|---|---|---|
| default | "Request a draft" primary/secondary button on existing Queue screen | offer accepted and permission allows drafting |
| disabled | Disabled with plain reason when permission blocks drafting, cap reached, or 3 new proposals already exist in rolling 7 days | precondition fails |
| loading | Disabled with progress "Drafting…" | request in flight |
| error | Plain reason shown (e.g. cap/permission/rate refusal); no draft produced | refusal or failure |
| success | Announcement "Draft requested — it will appear in the queue after self-evaluation"; draft enters self-evaluation as Pending | draft generated |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| disabledReason | string \| null | no | — | Plain reason when disabled |
| onRequest | function | yes | — | Starts drafting (same pipeline as daily cycle limits) |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width button ≥44×44 px near Queue header |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Inline button in Queue header |
| desktop (>1024px) | Inline button in Queue header |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `button` |
| Keyboard interaction | Enter/Space activates; disabled not focusable until reason is visible text |
| Label / aria-label | Visible label "Request a draft"; disabled reason associated via `aria-describedby` |
| Contrast ratio | WCAG AA |
| Screen reader | Result announced via `aria-live="polite"`; refusal reason via `role="status"`/text |
| Focus management | Focus remains on button; status message read |

### Usage Example

```
<RequestDraftButton disabledReason={reason} onRequest={requestDraft} />
```

---

## SetupChecklistCard

| Field | Value |
|---|---|
| Component | SetupChecklistCard |
| Description | Ordered four-step setup checklist shown on Queue first-run empty state (details also Dashboard/Settings) |
| Category | display |

### States

| State | Description | Trigger |
|---|---|---|
| default | Ordered steps 1–4: Instagram professional account → Meta app/Instagram Login → model API key → Razorpay; each done/pending and where it connects; next step highlighted (text, not colour alone) | first-run / setup incomplete |
| partial | Some steps done; remaining pending with action links to Settings | setup progress |
| complete | Card hidden; Queue can show proposals (only after setup, permissions/caps save and offer acceptance) | all prerequisites done |
| error | Plain message if a connection check fails + link to reconnect | checkbox/status |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| steps | array | yes | — | `{order,label,status,href,where}` for the four steps |
| prerequisites | object | yes | — | setup, permissionsCapsSaved, offerAccepted flags |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Stacked ordered list with full-width links ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Single column list |
| desktop (>1024px) | Panel at top of Queue above cards |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `section` labelled "Finish setup"; ordered list `ol` |
| Keyboard interaction | Links focusable; order natural |
| Label / aria-label | Each step status in text ("done"/"pending") not colour alone |
| Contrast ratio | WCAG AA |
| Screen reader | Heading and list read in order; step status announced as text |
| Focus management | Not a modal; no focus move on render |

### Usage Example

```
<SetupChecklistCard steps={steps} prerequisites={preconditions} />
```

---

## CapReachedBanner

| Field | Value |
|---|---|
| Component | CapReachedBanner |
| Description | Dashboard-only banner showing daily or lifetime model-cap reached state |
| Category | feedback / display |

### States

| State | Description | Trigger |
|---|---|---|
| hidden | Not rendered | caps not reached |
| daily | "Daily model cap (₹10/day) reached — loop paused until tomorrow (resets at midnight IST)." | daily cap reached on IST calendar date |
| lifetime | "Lifetime model cap (₹500) reached — the loop stops; this cap never resets and cannot be raised." | lifetime cap reached |
| unknown | Spend/state unknown shown as "unknown", never ₹0; never shows the cap banner as reached | state unreadable |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| state | `'none' \| 'daily' \| 'lifetime' \| 'paused-unreadable'` | yes | `'none'` | Derived from ledger/cap read; fail closed when unreadable |
| spendLabel | string | yes | — | Formatted spend or "unknown" |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width banner, text wraps, no horizontal scroll |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Full-width banner in Dashboard content |
| desktop (>1024px) | Full-width banner in Dashboard content |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `role="status"` (or `alert` when first appears on load) |
| Keyboard interaction | No interactive controls required |
| Label / aria-label | Text states cap and behaviour; not colour alone |
| Contrast ratio | Warning/danger token meets ≥ 4.5:1 on banner background |
| Screen reader | Banner text read; state change announced |
| Focus management | No focus move |

### Usage Example

```
<CapReachedBanner state={capState} spendLabel={spendLabel} />
```

---

## PublishOfferDialog

| Field | Value |
|---|---|
| Component | PublishOfferDialog |
| Description | Explicit owner confirmation for "Publish Offer & Activate Checkout" on Research & Offer |
| Category | feedback / confirmation |

### States

| State | Description | Trigger |
|---|---|---|
| disabled | Action unavailable with precondition checklist when offer not accepted or approved product file version missing | precondition fails |
| default | Dialog title "Publish Offer & Activate Checkout"; shows offer title, price and approved file version; note that this makes the buyer page public and requires individual owner approval regardless of permission mode; [Cancel] [Publish Offer & Activate Checkout] | action clicked when available |
| loading | Confirm disabled with progress | submit |
| error | Plain error, dialog stays open | save failure |
| success | Offer transitions Unpublished → Published; checkout activated; status announced; buyer page shows Pay CTA only when Published and approved file exists | confirm success |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| offer | object | yes | — | Title, price, state, approvedFileVersion |
| open | boolean | yes | — | Visibility |
| onCancel | function | yes | — | Closes without change |
| onConfirm | function | yes | — | Records individual owner approval and transitions state |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width dialog within viewport; buttons stacked ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Centered modal |
| desktop (>1024px) | Centered modal |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `role="dialog" aria-modal="true" aria-labelledby aria-describedby` |
| Keyboard interaction | Focus trap; Escape cancels; Tab cycles; Enter activates primary |
| Label / aria-label | Visible title/labels; confirmation button uses exact action name |
| Contrast ratio | WCAG AA |
| Screen reader | Title, consequence summary and button names announced; error via `role="alert"` |
| Focus management | Focus moves to Cancel or dialog first focusable; on close returns to trigger; success focus to status message |

### Usage Example

```
<PublishOfferDialog offer={offer} open={open} onCancel={close} onConfirm={publishOffer} />
```

---

## UnpublishOfferDialog

| Field | Value |
|---|---|
| Component | UnpublishOfferDialog |
| Description | Explicit owner confirmation for "Unpublish Offer & Disable Checkout" on Research & Offer |
| Category | feedback / confirmation |

### States

| State | Description | Trigger |
|---|---|---|
| default | Title "Unpublish Offer & Disable Checkout"; explains the pay CTA is immediately removed and new purchases blocked; existing buyers' delivery obligations are unaffected; [Cancel] [Unpublish Offer & Disable Checkout] | action clicked when Published |
| loading | Confirm disabled with progress | submit |
| error | Plain error, dialog stays open | save failure |
| success | Offer transitions to Unpublished; pay CTA removed from buyer page; new purchases blocked; status announced | confirm success |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| offer | object | yes | — | Current Published offer |
| open | boolean | yes | — | Visibility |
| onCancel | function | yes | — | Closes without change |
| onConfirm | function | yes | — | Transitions to Unpublished and disables checkout |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width dialog within viewport; buttons stacked ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Centered modal |
| desktop (>1024px) | Centered modal |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `role="dialog" aria-modal="true" aria-labelledby aria-describedby` |
| Keyboard interaction | Focus trap; Escape cancels; Tab cycles |
| Label / aria-label | Visible action label; consequence text |
| Contrast ratio | WCAG AA |
| Screen reader | Dialog content announced; error via `role="alert"` |
| Focus management | Returns focus to trigger on close; success to status message |

### Usage Example

```
<UnpublishOfferDialog offer={offer} open={open} onCancel={close} onConfirm={unpublishOffer} />
```

---

## ProductFileVersionPanel

| Field | Value |
|---|---|
| Component | ProductFileVersionPanel |
| Description | Studio surface to upload/supply the final PDF/template, approve a version and see version history |
| Category | input + display |

### States

| State | Description | Trigger |
|---|---|---|
| empty | "No approved file — checkout inactive; buyer page shows coming soon." + upload prompt | no file versions |
| default | Current approved version + status; upload new version; approve version; version history list/table | versions exist |
| loading | Uploading/saving progress; buttons disabled | upload/approve in flight |
| error | Plain field/file error (e.g. unreadable file) + retry | upload/approve failure |
| success | New approved version stored privately with versioning; new checkouts/grants reference it; existing grants keep earlier version; announced | approval saved |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| versions | array | yes | — | `{id, label, status, approvedAt}` |
| currentVersion | object \| null | yes | — | Approved version or null |
| onUpload | function | yes | — | Uploads new version |
| onApprove | function | yes | — | Approves a version |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Stacked controls and history list; controls ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Panel with stacked controls |
| desktop (>1024px) | Panel within Studio column; history table |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `section` labelled "Product file"; table/list with headers |
| Keyboard interaction | Tab through upload/approve controls; Enter/Space activate |
| Label / aria-label | Visible labels for file input and version status |
| Contrast ratio | WCAG AA |
| Screen reader | Approval result announced via `aria-live="polite"`; file errors via `role="alert"` |
| Focus management | Focus remains on control; status announced |

### Usage Example

```
<ProductFileVersionPanel versions={versions} currentVersion={current} onUpload={upload} onApprove={approve} />
```

---

## OfferDecisionCard

| Field | Value |
|---|---|
| Component | OfferDecisionCard |
| Description | Research & Offer panel for reviewing an offer proposal, accepting it, asking for another, and taking the explicit publish/unpublish owner actions |
| Category | display + input |

### States

| State | Description | Trigger |
|---|---|---|
| default | Shows offer title/format, price in ₹99–₹149 band, buyer, reasoning, cited sources (SafeAnchor links + dates), StatusBadge offer state (`Unpublished`/`Published`), [Accept offer], [Propose another]; publish precondition checklist (offer accepted? approved product file version?) | Research & Offer load with proposal |
| accepted-unpublished | Offer accepted as internal decision (offer stays `Unpublished`); content may be queued; publish action enabled only if approved product file version exists | Accept offer saved |
| publish-unavailable | [Publish Offer & Activate Checkout] present but disabled with plain reason and precondition checklist when offer not accepted or no approved file version | precondition missing |
| publish-available | [Publish Offer & Activate Checkout] opens `PublishOfferDialog`; individual owner approval regardless of permission mode | accepted + approved file |
| published | StatusBadge `Published`; [Unpublish Offer & Disable Checkout] opens `UnpublishOfferDialog`; note that checkout is active and pay CTA shows only when Published + approved file | publish confirmed |
| loading | Actions disabled with progress ("Saving…", "Proposing another…") | request in flight |
| error | Plain-language error, input retained, retry possible | save/action failure |
| empty | `EmptyState` "Run research first" | no proposal yet |
| partial | Cited research shows what loaded and what did not + Retry; unknowns labelled, no fabricated numbers | source fetch partial failure |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| offer | object | yes | — | title, priceBand (₹99–₹149), buyer, reasoning, sources, state (`Unpublished`/`Published`), accepted flag |
| approvedFileVersion | object \| null | yes | — | Required precondition for publish |
| onAccept | function | yes | — | Saves internal acceptance only (offer stays Unpublished) |
| onProposeAnother | function | yes | — | Replaces previous proposal; keeps nothing queued until accepted |
| onPublish | function | yes | — | Opens `PublishOfferDialog`; submits explicit owner approval and transitions to Published |
| onUnpublish | function | yes | — | Opens `UnpublishOfferDialog`; transitions to Unpublished and disables checkout |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px) | Single-column card; actions stacked ≥44×44 px; source links wrap |
| tablet (761–1180px) | Card spans content column; actions inline when space permits |
| desktop (>1024px) | Card in Research & Offer content column; actions inline |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `section` labelled by offer title; dialog flows use labelled `role="dialog"` modals |
| Keyboard interaction | Tab through actions, Enter/Space activate; dialogs trap focus, Escape cancels, focus returns to trigger |
| Label / aria-label | Visible labels for status, price, preconditions; source links descriptive; status text+icon |
| Contrast ratio | WCAG AA (4.5:1 text, 3:1 controls) |
| Screen reader | Offer state, precondition reasons and action results announced via `aria-live="polite"`; errors `role="alert"` |
| Focus management | After Accept/Propose another, focus moves to card status message; dialog close returns to trigger |

### Usage Example

```
<OfferDecisionCard offer={offer} approvedFileVersion={file} onAccept={accept} onProposeAnother={proposeAnother} onPublish={openPublish} onUnpublish={openUnpublish} />
```

---

## PublishFailureCard

| Field | Value |
|---|---|
| Component | PublishFailureCard |
| Description | Queue card state showing a plain-language publish failure reason and a Retry action; the item stays unpublished |
| Category | feedback + action |

### States

| State | Description | Trigger |
|---|---|---|
| default | StatusBadge `Publish failed`; plain-language failure reason (limit reached, expired container or API error) shown on card; [Retry] presented; item stays unpublished | publish failure |
| retrying | Retry disabled with progress; uncertain outcomes reconciled before retry (never blind republish) | Retry clicked |
| success | Card moves to `Publishing`/`Published` (under Approved filter); status announced | retry succeeds |
| error | Plain reason updated; Retry remains available; item stays unpublished | retry fails |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| failureReason | string | yes | — | Plain-language reason for owner |
| uncertainOutcome | boolean | no | false | When true, reconciliation/manual review is shown before retry (never blind retry) |
| onRetry | function | yes | — | Retries publish using stable idempotency/operation key after reconciliation |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px) | Reason and action stack full-width; Retry ≥44×44 px |
| tablet (761–1180px) | Inside card; action inline |
| desktop (>1024px) | Inside card; action inline |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | Card region; error text `role="alert"` on first appearance |
| Keyboard interaction | Retry native button, Tab + Enter/Space |
| Label / aria-label | Visible failure reason and button label "Retry" |
| Contrast ratio | WCAG AA |
| Screen reader | Failure reason announced; retry result announced via `aria-live="polite"` |
| Focus management | After Retry, focus stays on button/status message in card |

### Usage Example

```
<PublishFailureCard failureReason={reason} uncertainOutcome={uncertain} onRetry={retryPublish} />
```

---

## SetupProgress

| Field | Value |
|---|---|
| Component | SetupProgress |
| Description | First-run progress indicator on Dashboard showing setup step n of 4 and what remains before go-live |
| Category | display |

### States

| State | Description | Trigger |
|---|---|---|
| hidden | Not rendered when setup complete | all steps done |
| first-run | "First-run setup: step n of 4" with done/pending per step and where each connects; next step highlighted with text label (not colour alone) | first-run owner |
| complete | Setup complete; go-live prerequisites summary (setup, permissions/caps saved, offer accepted) shown as done/pending text | progress |
| error | Plain message when connection status cannot be read + Reconnect link to Settings | check failure |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| steps | array | yes | — | Ordered four steps with status `done`/`pending` and where each connects |
| prerequisites | object | yes | — | setup, permissionsCapsSaved, offerAccepted booleans |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px) | Stacks above KPI cards, single column |
| tablet (761–1180px) | Full-width summary line above cards |
| desktop (>1024px) | Full-width summary line in Dashboard header area |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `section` labelled "First-run setup progress"; ordered list for steps |
| Keyboard interaction | Links/keyboard accessible where actions exist |
| Label / aria-label | Step status as text ("done"/"pending"), never colour alone |
| Contrast ratio | WCAG AA |
| Screen reader | Step n of 4 and each step status read in order |
| Focus management | No focus move |

### Usage Example

```
<SetupProgress steps={steps} prerequisites={preconditions} />
```

---

## PermissionModeForm

| Field | Value |
|---|---|
| Component | PermissionModeForm |
| Description | Settings form to choose one of No Permission / Ask Every Time / Allow Once / Allow Automatically for internal actions only |
| Category | input |

### States

| State | Description | Trigger |
|---|---|---|
| default | Radio group with plain helper text per mode; note that public actions always need Queue approval; [Save] | Settings load |
| loading | Save disabled with progress | save |
| error | Field-level plain error / failed save | validation or save failure |
| success | Whether permission scope, owner decision, timestamp and expiry recorded; announced | save success |
| disabled | Save disabled when unchanged | no edits |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| mode | `'none' \| 'ask' \| 'once' \| 'auto'` | yes | — | Current saved mode |
| onSave | function | yes | — | Saves mode + records scope, decision, timestamp, expiry |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Radio options stacked with 44×44 px hit areas; Save full-width |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Single column form |
| desktop (>1024px) | Single column form in Settings panel |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `radiogroup` with `fieldset`/`legend`; native radio inputs |
| Keyboard interaction | Arrow keys move within radio group; Tab to Save; Enter/Space activate |
| Label / aria-label | Visible legend and per-option labels/helper text |
| Contrast ratio | WCAG AA |
| Screen reader | Each option label and helper read; save result announced |
| Focus management | Focus stays on selected radio/Save; status announced |

### Usage Example

```
<PermissionModeForm mode={mode} onSave={saveMode} />
```

---

## MetricsCard

| Field | Value |
|---|---|
| Component | MetricsCard |
| Description | Per-post metrics card showing reach, saves, clicks (own `/go/[token]` click-outs) and sales with timestamps; missing values "not yet measured" |
| Category | display |

### States

| State | Description | Trigger |
|---|---|---|
| default | Shows values + timestamp, or "not yet measured" where missing (never 0) | metrics loaded |
| loading | Skeleton card | load |
| partial | Some metrics available, others "not yet measured" | partial data |
| error | Last-updated time + Retry; never fabricated values | fetch failure |
| empty | No published posts yet → Published & Metrics EmptyState | no posts |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| post | object | yes | — | id, publishedAt, instagram link |
| metrics | object | yes | — | reach, saves, clicks, sales (number \| null), lastUpdatedAt, error |
| onRetry | function | no | — | Retry fetch |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width stacked metrics with text labels |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Card grid |
| desktop (>1024px) | Card grid with tabular numerals |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `article`/`figure` with labelled metrics; values in text with units |
| Keyboard interaction | Retry/link focusable; no drag/hover-only info |
| Label / aria-label | Labels "Reach", "Saves", "Clicks", "Sales" plus timestamp; missing text explicit |
| Contrast ratio | WCAG AA |
| Screen reader | Values and "not yet measured" read in text |
| Focus management | Not modal |

### Usage Example

```
<MetricsCard post={post} metrics={metrics} onRetry={loadMetrics} />
```

---

## SuggestionSlot

| Field | Value |
|---|---|
| Component | SuggestionSlot |
| Description | Single suggestion slot on Published & Metrics; shows one evidence-based suggestion (or the 30-day verdict in the same slot) with Accept/Skip and supporting evidence |
| Category | display + actions |

### States

| State | Description | Trigger |
|---|---|---|
| empty | "No suggestion yet — one change at a time after real measurements." | no measured suggestion |
| default | Shows suggestion title, supporting evidence, source metrics, reasoning and expected outcome before Accept or Skip; [Accept] [Skip] | suggestion raised |
| loading | Accept/Skip disabled while saving | decision submit |
| success | Decision recorded with evidence; slot closed for remainder of 30-day window (only reused for final verdict); announced | Accept or Skip |
| error | Plain error + retry; no false confirmation | save failure |
| verdict | `VerdictPanel` content replaces suggestion in the same slot (never a second suggestion) | 30-day deadline with no sale |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| suggestion | object \| null | yes | — | title, evidence, sourceMetrics, reasoning, expectedOutcome |
| onAccept | function | yes | — | Records accepted change with evidence |
| onSkip | function | yes | — | Records Skipped decision |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width panel; evidence list stacked; actions ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Panel in Published & Metrics column |
| desktop (>1024px) | Panel in Published & Metrics column |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `section` labelled "Suggested change"; actions native buttons |
| Keyboard interaction | Tab to Accept/Skip; Enter/Space activate |
| Label / aria-label | Visible evidence/source/expected outcome labels |
| Contrast ratio | WCAG AA |
| Screen reader | Evidence, source metrics, reasoning and expected outcome read before actions; result announced |
| Focus management | Focus stays on action; moves to status message after decision |

### Usage Example

```
<SuggestionSlot suggestion={slot} onAccept={accept} onSkip={skip} />
```

---

## VerdictPanel

| Field | Value |
|---|---|
| Component | VerdictPanel |
| Description | 30-day no-sale verdict rendered inside the single suggestion slot with evidence summary, suggested change and Accept/Decline |
| Category | display + actions |

### States

| State | Description | Trigger |
|---|---|---|
| default | "30 days ended with no sale. Evidence: ... Suggested change: ..." + [Accept suggested change] [Decline] | deadline reached, no verified sale |
| loading | Actions disabled while saving | decision submit |
| success | Decision recorded with evidence; applies to next loop iteration (Accept) or records keep current approach (Decline); announced | decision |
| error | Plain error + retry | save failure |
| success-verdict | Verified first-rupee verdict display when evidence complete (shown in place of no-sale verdict) | deadline with complete evidence |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| verdict | object | yes | — | deadline, evidenceSummary, suggestedChange, outcome ('no-sale' \| 'verified') |
| onAccept | function | yes | — | Accepts suggested change |
| onDecline | function | yes | — | Declines and records keeping current approach |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width panel; actions stacked ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Same slot layout |
| desktop (>1024px) | Same slot layout |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `section` labelled "30-day verdict" |
| Keyboard interaction | Tab/Enter/Space on actions |
| Label / aria-label | Visible "Evidence" and "Suggested change" labels; dates in IST |
| Contrast ratio | WCAG AA |
| Screen reader | Verdict text and evidence summary read; decision announced |
| Focus management | Focus to status message after decision |

### Usage Example

```
<VerdictPanel verdict={verdict} onAccept={acceptVerdict} onDecline={declineVerdict} />
```

---

## EvidenceConfirmationPanel

| Field | Value |
|---|---|
| Component | EvidenceConfirmationPanel |
| Description | Owner confirmation on Published & Metrics that the payer is a stranger and the purchase came through the Instagram loop, with timing against the 30-day window |
| Category | input / display |

### States

| State | Description | Trigger |
|---|---|---|
| default | Checkboxes "Payer is a stranger" and "Came through this Instagram loop"; [Confirm stranger/loop evidence]; shows payment record, delivery confirmation status and timing | payment exists |
| partial | Delivery pending or attribution missing shown as pending / not counted; evidence incomplete | missing evidence |
| loading | Confirm disabled with progress | submit |
| success | Positive confirmation records; three-part evidence complete inside window; announced | confirm |
| negative | Owner records negative confirmation with reason (known payer OR purchase not originating from this Instagram loop); not success | negative confirm |
| error | Plain error + retry | save failure |
| late | After verdict/30-day deadline, late positive confirmation cannot convert verdict into success; plain message shown | post-deadline attempt |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| evidence | object | yes | — | payment, delivery, attribution validity, ownerConfirmation, timing |
| onConfirm | function | yes | — | Records positive or negative confirmation with reason if negative |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Stacked checkboxes with ≥44×44 px labels; button full-width |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Single column panel |
| desktop (>1024px) | Panel within Published & Metrics |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `fieldset` with `legend`; native checkboxes with visible labels |
| Keyboard interaction | Space toggles checkboxes; Tab to Confirm; Enter/Space activates |
| Label / aria-label | Visible labels; negative reason radio + text field labelled |
| Contrast ratio | WCAG AA |
| Screen reader | Evidence status and timing read; result announced; invalid state explained |
| Focus management | Focus to status message after confirm |

### Usage Example

```
<EvidenceConfirmationPanel evidence={evidence} onConfirm={confirmEvidence} />
```

---

## DeliveryFailureAlert

| Field | Value |
|---|---|
| Component | DeliveryFailureAlert |
| Description | Published & Metrics alert "Payment received — delivery failed" with Retry delivery (confirmation dialog) |
| Category | feedback + action |

### States

| State | Description | Trigger |
|---|---|---|
| hidden | Not rendered | no delivery failure |
| default | Alert with payment amount/date/offer, delivery status "failed", [Retry delivery] | delivery failure event |
| pending | Delivery shown as pending (not recorded), with [Resend download link] recovery while pending | payment received, buyer not downloaded |
| confirming | Retry delivery confirmation dialog: title "Retry delivery?"; body "We will try to prepare the download link again for this paid order. The buyer keeps the same payment record."; buttons [Cancel] [Retry delivery] (destructive/consequential pattern, focus trap, Escape cancels) | Retry clicked |
| loading | Retry disabled with progress | retry in flight |
| success | Delivery ready; alert clears; announced | retry succeeds |
| error | Plain error + retry remains available | retry fails |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| payment | object | yes | — | amount, date, offer, deliveryStatus |
| onRetryDelivery | function | yes | — | Retries delivery after confirmation |
| onResendLink | function | no | — | Recovery while pending |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Full-width alert; action stacked ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Full-width alert on Published & Metrics |
| desktop (>1024px) | Full-width alert on Published & Metrics |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `role="alert"`; confirmation dialog proper modal |
| Keyboard interaction | Tab/Enter/Space; dialog focus trap |
| Label / aria-label | Visible alert text; button label "Retry delivery" |
| Contrast ratio | Danger token meets ≥ 4.5:1 text contrast on alert background |
| Screen reader | Alert announced immediately; retry result announced |
| Focus management | Focus to alert/status after appearance; dialog returns focus to Retry |

### Usage Example

```
<DeliveryFailureAlert payment={payment} onRetryDelivery={retryDelivery} onResendLink={resendLink} />
```

---

## ReferralEntryForm (`/go`)

| Field | Value |
|---|---|
| Component | ReferralEntryForm |
| Description | Buyer-facing referral-code entry page at `/go` (new page; not an automatic redirect) |
| Category | input |

### States

| State | Description | Trigger |
|---|---|---|
| default | `h1` "Enter your referral code"; code input; [Continue to offer]; plain explanation of where code is found | page load |
| loading | Continue disabled with progress while validating | submit |
| error-invalid | Clear plain-language error "That code is not valid or has expired. Check the code in the post and try again."; attributed checkout prevented; buyer can correct the code | invalid/expired code |
| error-missing | Empty submit does not proceed; guidance message "No code entered. Enter the code from the post, or continue without a code — this purchase will not be counted toward any post." is shown, the code field + [Continue to offer] stay available, and a distinct secondary control **[Continue without a code]** appears | [Continue to offer] clicked with empty field |
| missing-continue | Buyer activates [Continue without a code]; proceeds to offer/checkout with attribution explicitly empty; resulting payment/sale is recorded unattributed and not counted against any post | [Continue without a code] clicked |
| success | Validated token carried into Razorpay order + payment record; buyer proceeds to offer/checkout | valid code |
| unpublished | Offer Unpublished → single "coming soon" state with no checkout | offer not Published |
| loading-offer | Skeleton while offer status loads | initial load |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| offerState | `'published' \| 'unpublished' \| 'loading' \| 'error'` | yes | — | Controls coming-soon vs form |
| onContinue | function | yes | — | Validates code before checkout and carries token into order/payment record |
| onContinueWithoutCode | function | yes | — | Proceeds with empty attribution; sale recorded unattributed and never counted against any post (AC5.3.5) |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Single column; input/button full-width ≥44×44 px; readable type |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Centered column |
| desktop (>1024px) | Centered narrow column |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | Native `form`, labeled `input`, `button`; error `role="alert"` and linked with `aria-describedby` |
| Keyboard interaction | Tab from input to Continue; Enter submits; visible focus |
| Label / aria-label | Visible label "Referral code"; helper text; screen-reader support |
| Contrast ratio | Text 4.5:1, controls 3:1 (legacy `src/ui/tokens.css`) |
| Screen reader | Error and validation result announced; no colour-only signalling |
| Focus management | Focus on code input on load; on error focus moves to error summary or stays with described input |

### Usage Example

```
<ReferralEntryForm offerState={state} onContinue={validateCode} onContinueWithoutCode={continueWithoutCode} />
```

---

## BuyerProductPage states (`/buy/[token]`)

| Field | Value |
|---|---|
| Component | BuyerProductPage |
| Description | Public product page at `/buy/[token]`; Pay CTA only when offer Published and approved file version exists |
| Category | display + action |

### States

| State | Description | Trigger |
|---|---|---|
| published-ready | Offer title, what buyer gets, price ₹99–₹149, delivery promise, [Pay ₹___ with Razorpay]; optional valid referral attribution note | offer Published + approved file |
| coming-soon | Single "coming soon" page with no Pay CTA, no 404 alternative | offer Unpublished or missing approved file |
| paying | Pay button disabled with progress | checkout start |
| payment-succeeded-ready | "Payment received — thank you. [Download your PDF/template]" (on-page link; delivery grant expiry/limits shown) | payment confirmed + delivery ready |
| payment-succeeded-failed | "Payment received. Your download link could not be prepared. We have the payment record; the owner has been notified. [Retry]" | delivery failed |
| payment-failed | Plain message + retry; nothing delivered or recorded as paid | failed/cancelled payment |
| delivery-pending | Download not yet opened; delivery shown pending (owner side) not recorded | buyer hasn't downloaded |
| loading | Skeleton / button progress | load/checkout |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| offer | object \| null | yes | — | Published offer details, price, approvedFileVersion |
| attribution | object \| null | no | — | Valid post/referral code carried into payment record |
| paymentState | string | no | — | idle / paying / succeeded / failed |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Single column; Pay CTA full-width ≥44×44 px |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Centered readable column |
| desktop (>1024px) | Centered readable column |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `main` landmark; `h1` offer title; Pay button native |
| Keyboard interaction | Keyboard entry = Pay button or first focusable; Enter/Space activates |
| Label / aria-label | Price and action labelled in text; download link descriptive with format/expiry |
| Contrast ratio | Text 4.5:1, controls 3:1 (legacy tokens) |
| Screen reader | Payment and delivery state changes announced via `aria-live`; errors `role="alert"` |
| Focus management | After Pay success, focus moves to success heading/download link; after error, to error message |

### Usage Example

```
<BuyerProductPage offer={offer} attribution={attribution} paymentState={paymentState} />
```

---

## PlaybookEntry (read-only)

| Field | Value |
|---|---|
| Component | PlaybookEntry |
| Description | Read-only Playbook record entry showing decision, evidence and first-rupee evidence status |
| Category | display |

### States

| State | Description | Trigger |
|---|---|---|
| empty | "Nothing recorded yet" EmptyState | no records |
| default | Date, decision, evidence (source/metric), first-rupee evidence rows (payment, delivery, owner confirmation, timing) | record exists |
| expanded | Long entry expanded via "Show more" | user click |
| loading | Skeleton | load |
| error | Plain error + retry | load failure |

### Props / Inputs

| Prop | Type | Required | Default | Description |
|---|---|---|---|---|
| entry | object | yes | — | date, decision, evidence, firstRupeeEvidence |
| evidenceStatus | object | no | — | payment, delivery, ownerConfirmation, timing flags |

### Responsive Behaviour

| Breakpoint | Behaviour |
|---|---|
| mobile (console ≤760px / legacy <820px) | Stacked entries, full-width |
| tablet (console 761–1180px; ≤1000px stacking / legacy ≥820px) | Single column |
| desktop (>1024px) | Single column with readable measure |

### Accessibility

| Requirement | Implementation |
|---|---|
| ARIA role | `article` per entry; headings in order |
| Keyboard interaction | "Show more" button focusable, Enter/Space toggles |
| Label / aria-label | Evidence labels in text; statuses in text not colour |
| Contrast ratio | WCAG AA |
| Screen reader | Expanded state announced (button aria-expanded) |
| Focus management | Focus stays on Show more control |

### Usage Example

```
<PlaybookEntry entry={entry} evidenceStatus={status} />
```

---

## Error, empty and loading conventions

| Convention | Specification |
|---|---|
| Loading | Use existing `Skeleton` (`console`) or plain loading text/disabled controls (`src/ui`); mark `aria-busy="true"`. |
| Empty | Use existing `EmptyState` (`console`) or `Empty` (`src/ui`); state what will appear and the next action where useful. |
| Error | Plain-language sentence, what happened and what to do; `role="alert"`; field-level errors tied to inputs via `aria-describedby`; never raw stack traces/secrets. |
| Success | `aria-live="polite"` status message (console) or visible success text; no colour-only cue. |
| Partial/unknown | Metrics: "not yet measured". Spend/cap state unreadable: "unknown". Never 0/₹0. |
| Confirmation | Consequential actions require explicit confirmation dialog (Q3 A); dialog buttons use exact action names. |
| Fail-closed | If cap/permission/rule/state check fails or is unreadable, action is blocked, explanation shown, no model-spend or external action occurs. |

## State transition flows

```
Proposal: Pending --Approve--> Approved --Publish--> Publishing --> Published
          Pending/Pending-or-Rejected/Approved(unpublished) --Edit+Save--> self-evaluation
              pass --> Pending (fresh approval required)
              fail --> Rejected (failed checks visible, editable)
          Pending --Reject--> Rejected (optional reason)
          Pending --Publish attempt--> refused (not publishable)

Offer:    Unpublished --[Publish Offer & Activate Checkout, owner approval]--> Published (checkout active)
          Published --[Unpublish Offer & Disable Checkout, owner approval]--> Unpublished (CTA removed, purchases blocked)

Delivery: payment verified (paid transaction only) --> delivery pending --> delivery recorded
          delivery failed --> [Retry delivery] --(confirm dialog)--> retry --> recorded or failed
          verified sale requires delivery confirmation + valid post/referral attribution + owner confirmation inside 30 days

Referral: /go code entry --valid--> token carried to Razorpay order/payment record --> attributed sale
          /go code entry --invalid/expired--> clear error, attributed checkout prevented, buyer can correct
          /go/[token] click-out --> redirect; click activity only; never creates sale/payment/revenue
```

## Existing primitives reused (no new library)

- Console: `Panel`, `KpiCard`, `StatusBadge`, `Banner`, `Skeleton`, `EmptyState`, `InlineChart`, `SafeAnchor`, `Money`, `Table` (`src/components/console/primitives.tsx`), `ConsoleShell` (`shell.tsx`).
- Legacy: `Button`, `Banner`, `Empty`, `Field` (`src/ui/*.tsx`) and `src/ui/tokens.css`.
- No external component library, icon font or web-font download added; inline SVG/system fonts only.
