# User Stories — 261217-first-rupee

Upstream sources: `requirements.md`, `business-overview.md`, `component-inventory.md`, `team-practices.md`, `personas.md`.

Format: "As a [persona], I want [goal], so that [benefit]". Priorities follow the owner's Q4 rule: Must Have = walking skeleton and first-rupee evidence (approval boundary, publish, payment/delivery, evidence, caps); Should Have = full loop depth (research/offer breadth, content depth, suggestions/daily cycle); Could Have = later nice-to-haves (out of scope); Won't Have = locked out-of-scope items. Every acceptance criterion is in full Given/When/Then shape and states one behaviour. Story IDs: `US{group}.{seq}`; acceptance criterion IDs: `AC{group}.{seq}.{seq}`; traceability to `requirements.md` IDs is recorded per story and in `traceability.json`.

## Epic US1 — Onboarding, connections, security and screen setup (FR1, NFR1 basics)

### US1.1 Owner signs in and lands on the Queue with filters
- **Story:** As the Owner, I want to sign in to my single owner account and land on the Queue with a first-run setup card and status filters, so that I know what to do next and can review proposals by status.
- **Priority:** Must Have
- **Dependencies/Relationships:** Prerequisite for all owner review stories (US4.1, US4.2, US4.3).
- **INVEST:** Independent of backend setup; Valuable as the entry to the approval boundary; Testable via the Queue screen and states; Small — one screen with landing, setup card and filter states; Negotiable on filter label wording; Estimable from existing `/console/approvals`.
- **ACs:**
  - AC1.1.1 Given valid owner credentials, when the owner submits the sign-in form, then the owner lands on the Queue (`/console/approvals`) and sees pending proposals or the first-run setup card.
  - AC1.1.2 Given the system has no connected accounts yet, when the owner lands on the Queue, then the setup card lists the ordered four setup steps and where each is connected.
  - AC1.1.3 Given invalid owner credentials, when the owner submits the sign-in form, then a plain-language error appears and the entered value is kept.
  - AC1.1.4 Given proposals with several statuses exist, when the owner chooses the Pending, Approved or Rejected filter, then only items with that status are listed.
  - AC1.1.5 Given a chosen filter has no matching proposals, when the list renders, then an empty-state message explains there are no items for that filter.
  - AC1.1.6 Given version one, when anyone looks for a public sign-up or second-owner-account creation path, then no such path exists (only the single owner account can sign in).
- **Trace:** FR1.1, FR1.4, FR4.4.

### US1.2 Owner connects the Instagram professional account
- **Story:** As the Owner, I want to connect my Instagram professional account through Instagram Login, so that the loop can publish approved content and read insights for loop-published posts.
- **Priority:** Must Have
- **Dependencies/Relationships:** Prerequisite for US5.1 (publish), US5.2 (insights), US9.1 (daily cycle).
- **INVEST:** Independent of content drafting; Valuable for the publish path; Testable with connected/disconnected/personal-account states; Small — one connection flow; Negotiable on connection copy; Estimable from existing U5 connection module.
- **ACs:**
  - AC1.2.1 Given a Creator/Business Instagram account, when the owner completes Instagram Login with `instagram_business_basic`, `instagram_business_content_publish` and `instagram_business_manage_insights`, then the connection shows connected with the account name.
  - AC1.2.2 Given the token is revoked or disconnected, when the connection check runs, then the status shows disconnected and offers Reconnect.
  - AC1.2.3 Given a personal (non-professional) Instagram account, when the owner tries to connect, then the system explains in plain language that a professional account is required.
  - AC1.2.4 Given Instagram Login completed but `instagram_business_manage_insights` is not granted or unavailable, when setup checks the connection, then setup fails clearly showing the missing insights permission and no metrics are fabricated.
- **Trace:** FR1.2.

### US1.3 Owner connects the model API key and Razorpay securely
- **Story:** As the Owner, I want to connect my model-provider API key and Razorpay account with encrypted storage, so that content generation and payments work without exposing keys.
- **Priority:** Must Have
- **Dependencies/Relationships:** Prerequisite for US2.1 (research), US3.1 (drafting), US6.2 (payment webhook).
- **INVEST:** Independent of UI review flows; Valuable for secure live path; Testable via connection states and log checks; Small — two connection forms; Negotiable on provider field labels; Estimable from existing u1 secret store.
- **ACs:**
  - AC1.3.1 Given valid model-provider and Razorpay credentials, when the owner saves them, then both connections show connected.
  - AC1.3.2 Given valid model-provider and Razorpay credentials, when the owner saves them, then the secrets are stored encrypted and never shown back in any screen.
  - AC1.3.3 Given a saved secret is used in any request, when the app writes a log or error, then no secret or token appears in the logged text.
  - AC1.3.4 Given a missing or invalid key, when the owner saves the connection, then a plain-language error names the field and the expected form.
- **Trace:** FR1.3, NFR1.

### US1.4 Owner follows the ordered setup checklist and gate
- **Story:** As the Owner, I want an ordered setup checklist and a gate that blocks live publishing and payment until setup, permissions/caps save and offer acceptance are complete, so that the live path only starts when everything is ready.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US1.2, US1.3; gates US5.1 and US6.1/US6.2.
- **INVEST:** Independent as a readiness gate; Valuable to prevent half-configured live actions; Testable by state transitions; Small — checklist + gate checks; Negotiable on checklist wording; Estimable from existing readiness checks.
- **Surface-to-route mapping (verified against the actual codebase):**

  | Surface | Route | Status / new components |
  |---|---|---|
  | Queue | `/console/approvals` | Existing U8 ReviewDesk surface; new components: first-run setup card, Request Draft control, Ask Every Time permission cards, Edit/Reject dialog states |
  | Dashboard | `/console/projects/[projectId]` | Existing project console; new components: cap-reached banner (single host), setup progress |
  | Research & Offer | `/console/projects/[projectId]/brain` | Existing U3 Brain view; new components: offer Accept / Propose another actions if absent; Publish Offer & Activate Checkout and Unpublish Offer & Disable Checkout controls |
  | Published & Metrics | `/console/projects/[projectId]/studio` | Existing U4 studio + U7 learning metrics; new components: single suggestion slot with Accept/Skip, delivery pending/failed/evidence-confirmation states |
  | Playbook | `/console/projects/[projectId]/brain` | Existing learning/playbook read-only view; new component: Playbook next-experiment entry display |
  | Settings (permissions, caps, connections) | `/console/settings` | Existing console settings route; new component: permission-mode controls. No `/console/projects/[projectId]/settings` route exists in the codebase; project-specific settings stay read from the existing project surfaces unless a new route is explicitly added and marked new |
  | Product-file upload/approval | `/console/projects/[projectId]/studio` | Existing studio surface; new component: product-file versioning and owner approval state |
  | Buyer product page | `/buy/[token]` | Existing buyer route; new components: post-payment delivery-ready / delivery-failed and evidence states if absent |
  | Referral entry (`/go`) | `/go` | New buyer-facing referral-code entry page (validate code before checkout, show clear error on invalid/expired code, prevent attributed checkout) — NOT an automatic redirect |
  | Referral click-out redirect | `/go/[token]` | Existing click-out redirect route (records the click-out and redirects to the destination); separate responsibility from the `/go` code-entry page |
  | Sign-in | `/signin` (legacy owner sign-in) | Existing route; no new sign-up path |

- **ACs:**
  - AC1.4.1 Given first-run state, when the owner opens the Queue, Dashboard or Settings, then the ordered four steps (Instagram professional account → Meta app → model API key → Razorpay) show each with done/pending and where each connects.
  - AC1.4.2 Given setup, permissions/caps save and offer acceptance are not all complete, when the owner opens the Queue, then no content proposals appear.
  - AC1.4.3 Given setup, permissions/caps save and offer acceptance are not all complete, when a live publish or checkout/payment is attempted, then it is blocked and the missing prerequisite is shown.
  - AC1.4.4 Given the owner is in the console, when the owner opens a console surface in the Surface-to-route mapping table above (Queue, Dashboard, Research & Offer, Published & Metrics, Playbook, Settings, product-file upload/approval), then the surface opens on that surface's explicitly paired console route (Queue → `/console/approvals`, Dashboard → `/console/projects/[projectId]`, Research & Offer → `/console/projects/[projectId]/brain`, Published & Metrics → `/console/projects/[projectId]/studio`, Playbook → `/console/projects/[projectId]/brain`, Settings → `/console/settings`, product-file upload/approval → `/console/projects/[projectId]/studio`). The public buyer pages (`/go`, `/buy/[token]`) and sign-in (`/signin`) remain mapped separately in the table and are not part of this console condition.
- **Trace:** FR1.4, FR1.5.

### US1.5 Owner's data is minimised, secured, retained and erased per V1 rules
- **Story:** As the Owner, I want my data and buyers' data kept to the V1 data inventory with sessions, same-origin checks and retention/deletion rules, so that privacy and security are built in from the start.
- **Priority:** Must Have
- **Dependencies/Relationships:** Applies across US1.1–US1.4 and US6.2–US6.4.
- **INVEST:** Independent as a cross-cutting security story; Valuable — protects owner and buyer data; Testable through field inventory, deletion timings and write checks; Small — documented rules mapped to specific checks; Negotiable on manual process wording; Estimable from existing owner-session and audit modules.
- **ACs:**
  - AC1.5.1 Given the V1 data inventory, when owner and buyer records are stored, then only the listed fields are kept (Owner: authentication ID, email if required, Instagram business ID, encrypted access token, settings, approval/audit records; Buyer: payment/order reference, amount, currency, status, timestamps, product version, delivery-grant ID, download timestamps/count).
  - AC1.5.2 Given owner or buyer records are stored, when stored data is inspected, then no card or bank details and no unnecessary buyer contact information are stored.
  - AC1.5.3 Given an Instagram connection is disconnected or the token is revoked, when the disconnection is processed, then the Instagram token is deleted immediately.
  - AC1.5.4 Given a transaction is completed, when 90 days pass after completion, then the operational buyer delivery data is deleted or anonymised.
  - AC1.5.5 Given accounting records are legally required, when their retention is checked, then they are kept only for the verified statutory period.
  - AC1.5.6 Given an access or erasure request, when the owner follows the documented manual process with identity verification, then data not legally required to be retained is deleted.
  - AC1.5.7 Given any owner-originated console write request, when it arrives without a valid owner session or from another origin, then it is rejected.
  - AC1.5.8 Given a provider webhook, when it arrives without a valid verified provider signature, then it is rejected (no owner session or browser Origin header is required).
  - AC1.5.9 Given a scheduled tick endpoint request, when it arrives without the dedicated scheduler credential, then it is rejected (no owner session or browser Origin header is required).
  - AC1.5.10 Given the pre-go-live check runs, when statutory retention is verified, then the applicable statutory retention period and its legal basis are verified and documented.
  - AC1.5.11 Given the pre-go-live check runs, when the manual buyer-data access/erasure process is verified, then the process is documented and tested before go-live.
  - AC1.5.12 Given a proposal edit is saved, when the audit entry is written, then it records actor, action, affected resource, timestamp and outcome without logging secrets.
  - AC1.5.13 Given an Instagram account connection or disconnection change completes, when the audit entry is written, then it records actor, action, affected resource, timestamp and outcome without logging secrets.
  - AC1.5.14 Given an owner-requested draft is requested, when the audit entry is written, then it records actor, action, affected resource, timestamp and outcome without logging secrets.
- **Trace:** NFR1.

## Epic US2 — Research, offer and deliverable file (FR2)

### US2.1 Owner receives sourced niche research
- **Story:** As the Owner, I want the AI to research demand, competitors and gaps with real cited sources, so that the offer is based on real evidence and never on fabricated numbers.
- **Priority:** Should Have
- **Dependencies/Relationships:** Depends on model-provider connection (US1.3); feeds US2.2 offer proposal.
- **INVEST:** Independent research step; Valuable — grounds the offer and no-fabrication fence; Testable via citations/unknowns/error states; Small — one research view; Negotiable on source count; Estimable from existing U3 research desk.
- **ACs:**
  - AC2.1.1 Given research runs, when it finishes, then it returns findings with source links and dates for demand, competitors and gaps in the Hindi/Hinglish niche.
  - AC2.1.2 Given a claim has no source, when the research is shown, then the claim is marked unknown or assumption rather than fact.
  - AC2.1.3 Given a source fetch fails, when the research page loads, then it shows what loaded and what did not, with a retry.
- **Trace:** FR2.1.

### US2.2 Owner reviews and accepts an offer and price
- **Story:** As the Owner, I want to review a proposed offer (PDF/template, ₹99–₹149 band) with price and cited reasoning and accept it or ask for another, so that I choose what gets sold.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US2.1; prerequisite for US3.1 (drafting) and US2.3 (deliverable). Offer publication and checkout activation ("Publish Offer & Activate Checkout") also depend on US2.3 completing product-file approval.
- **INVEST:** Independent as an owner decision; Valuable — owner chooses offer/price; Testable via accept/propose-another states; Small — one screen action pair; Negotiable on wording; Estimable from existing U3/U4 offer flow.
- **ACs:**
  - AC2.2.1 Given a proposed offer, when the owner opens Research & Offer (`/console/projects/[projectId]/brain`), then the screen shows product, price within ₹99–₹149, buyer, reasoning and cited sources with [Accept offer] and [Propose another].
  - AC2.2.2 Given the owner clicks Accept offer, when the offer is saved, then the offer becomes accepted as an internal decision only (not publicly published; the offer stays Unpublished) and content proposals may be queued.
  - AC2.2.3 Given the owner clicks Propose another, when a new proposal is returned, then the previous proposal is replaced and nothing is queued until an offer is accepted.
  - AC2.2.4 Given an accepted offer and an approved product file version, when the owner clicks "Publish Offer & Activate Checkout" on Research & Offer (`/console/projects/[projectId]/brain`), then the offer transitions from Unpublished to Published and checkout is activated.
  - AC2.2.5 Given the owner clicks "Publish Offer & Activate Checkout", when the action is taken, then it requires individual owner approval regardless of permission mode.
  - AC2.2.6 Given the offer details or the product file version is not approved, when the owner looks for "Publish Offer & Activate Checkout" on Research & Offer (`/console/projects/[projectId]/brain`), then the action is unavailable.
  - AC2.2.7 Given a Published offer, when the owner clicks "Unpublish Offer & Disable Checkout" on Research & Offer (`/console/projects/[projectId]/brain`), then the offer transitions to Unpublished, the pay CTA is immediately removed from the buyer page and new purchases are blocked.
  - AC2.2.8 Given an offer, when its state is shown or stored, then the only offer states used are Published and Unpublished.
- **Trace:** FR2.2, FR2.3, FR6.1.

### US2.3 Owner uploads and approves the versioned deliverable file
- **Story:** As the Owner, I want to upload or supply the final PDF/template on the product-file surface and approve a version, so that checkout and delivery grants only point at an approved file.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US2.2; prerequisite for US6.1 (product page checkout) and US6.3 (delivery).
- **INVEST:** Independent upload/approval action; Valuable — ensures a real approved product before sale; Testable via versioning and gating checks; Small — one upload/approval surface; Negotiable on file format details; Estimable from existing U4 media store.
- **ACs:**
  - AC2.3.1 Given the owner uploads or supplies the final PDF/template on `/console/projects/[projectId]/studio`, when the owner approves it, then the approved version is stored privately with versioning.
  - AC2.3.2 Given no approved file version exists, when a buyer opens the product page, then checkout is not active and a single "coming soon" state is shown.
  - AC2.3.3 Given an approved file changes to a new approved version, when a new checkout is created, then it references the newly approved version.
  - AC2.3.4 Given an approved file changes to a new approved version, when a new delivery grant is created, then it references the newly approved version.
  - AC2.3.5 Given existing delivery grants reference an earlier approved version, when the file is approved as a new version, then those existing grants keep their referenced version.
- **Trace:** FR2.4, FR6.1.

## Epic US3 — Content creation and self-evaluation (FR3)

### US3.1 Owner receives draft Instagram content proposal types only
- **Story:** As the Owner, I want draft Instagram content proposals (static image post, carousel, simple/silent reel) with preview and reasoning, so that I can review the right content types before anything goes public.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on accepted offer (US2.2), connected model/Razorpay setup (US1.3) and permission to draft (US4.2).
- **INVEST:** Independent drafting step; Valuable — content is the core loop output; Testable via proposal type checks and permission/cap blocks; Small — drafting entry in Queue; Negotiable on preview detail; Estimable from existing U4 content pipeline.
- **ACs:**
  - AC3.1.1 Given an accepted offer and permission to draft, when drafts are generated, then proposals of type static image post, carousel or simple/silent reel are queued with preview and one-sentence reasoning.
  - AC3.1.2 Given a draft request, when proposals are created, then no reply proposal, comment reply, listing proposal, automated DM or reel with audio/motion is produced.
  - AC3.1.3 Given drafting lacks permission or caps are exhausted, when a draft is requested, then no draft is produced and the reason is shown.
- **Trace:** FR3.1, FR3.2.

### US3.2 System self-evaluates every draft before the Queue
- **Story:** As the Owner, I want every draft self-evaluated against owner rules (R1–R7) and quality checks before it enters the Queue, so that unsafe or weak content never reaches my review.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US3.1; gates entry to US4.1 Queue.
- **INVEST:** Independent evaluation step; Valuable — protects quality and no-fabrication fences; Testable via rule violations and engine-error states; Small — evaluation check; Negotiable on quality rubric detail; Estimable from existing evaluator.
- **ACs:**
  - AC3.2.1 Given a draft violates an owner rule (e.g. an unsourced factual claim), when self-evaluation runs, then the draft is refused and does not enter the Queue.
  - AC3.2.2 Given a passing draft, when self-evaluation completes, then the draft enters the Queue as Pending with its evaluation result.
  - AC3.2.3 Given the rule engine errors, when evaluation runs, then the draft is refused (fail closed) and the reason is recorded.
  - AC3.2.4 Given a draft fails any mandatory owner-rule or quality check, when self-evaluation runs, then the draft is withheld from the approval queue and cannot be published.
  - AC3.2.5 Given a draft fails checks, when the failure is handled, then the failed checks are recorded and the draft can be corrected or regenerated.
- **Trace:** FR3.2.

### US3.3 Owner edits a proposal's caption, media selection/order or price note
- **Story:** As the Owner, I want to edit a proposal's caption, media selection/order or price note and have it return to Pending for fresh approval, so that edited content is never published without approval.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US3.2; affects US4.1 approval.
- **INVEST:** Independent edit state; Valuable — owner control over content; Testable via saved fields, re-evaluation and Pending status; Small — edit form state; Negotiable on edit form layout; Estimable from existing ReviewDesk editor.
- **ACs:**
  - AC3.3.1 Given a Pending, Rejected or Approved (not yet published) proposal, when the owner edits the caption text and saves, then the new caption is saved.
  - AC3.3.2 Given a Pending, Rejected or Approved (not yet published) proposal with media, when the owner changes which media is selected and saves, then the selection is saved.
  - AC3.3.3 Given a Pending, Rejected or Approved (not yet published) proposal with media, when the owner re-orders the media and saves, then the new order is saved.
  - AC3.3.4 Given a Pending, Rejected or Approved (not yet published) proposal, when the owner edits the price note and saves, then the new price note is saved.
  - AC3.3.5 Given any saved edit, when the edit is saved, then self-evaluation re-runs.
  - AC3.3.6 Given self-evaluation re-runs after an edit, when it passes, then the item returns to Pending.
  - AC3.3.7 Given self-evaluation re-runs after an edit, when it fails, then the item stays Rejected (visible under the Rejected filter), displays the failed quality checks and remains editable by the owner; after editing and resubmitting, self-evaluation re-runs and returns it to Pending only if it passes, otherwise it stays Rejected.
  - AC3.3.8 Given an edited proposal back in Pending, when publishing is attempted, then a new owner approval is required and the old approval does not carry over.
  - AC3.3.9 Given the owner cancels an edit, when the edit state closes, then the proposal is unchanged.
  - AC3.3.10 Given an Approved but not-yet-published proposal, when the owner edits it and saves, then the previous approval is invalidated immediately.
  - AC3.3.11 Given an edited Approved proposal after its previous approval is invalidated, when self-evaluation runs and passes, then the proposal returns to Pending for new owner approval.
  - AC3.3.12 Given an edited Approved proposal after its previous approval is invalidated, when self-evaluation fails, then the proposal is kept under Rejected with the failed checks visible.
  - AC3.3.13 Given an Approved proposal, when the owner has not edited it, then the previous approval remains valid and the proposal stays Approved.
  - AC3.3.14 Given an edited Approved proposal, when publishing is attempted, then the previous approval never carries over to the edited content.
- **Trace:** FR3.3.

### US3.4 Owner rejects a proposal with an optional reason
- **Story:** As the Owner, I want to reject a proposal with an optional reason and still be able to edit and resubmit it later, so that rejected content is never published.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US3.2; affects US4.1.
- **INVEST:** Independent reject dialog/state; Valuable — lets owner decline content; Testable via dialog states and Rejected/Pending transitions; Small — one dialog; Negotiable on reason prompt wording; Estimable from existing queue actions.
- **ACs:**
  - AC3.4.1 Given a Pending proposal, when the owner clicks Reject, then a confirmation dialog appears with a Reason (optional) field and Cancel / Reject proposal buttons.
  - AC3.4.2 Given the reject dialog, when the owner enters a reason and clicks Reject proposal, then the item moves to Rejected and the optional reason is stored if given.
  - AC3.4.3 Given the reject dialog, when the owner clicks Cancel, then the item stays Pending.
  - AC3.4.4 Given a Rejected proposal, when the owner edits and saves it and the draft passes self-evaluation, then it returns to Pending for fresh approval.
  - AC3.4.5 Given a Rejected proposal, when the owner edits and saves it and the draft fails self-evaluation, then it stays Rejected (visible under the Rejected filter), displays the failed quality checks and remains editable by the owner; after editing and resubmitting, self-evaluation re-runs and returns it to Pending only if it passes, otherwise it stays Rejected.
  - AC3.4.6 Given a Rejected proposal, when no edit occurs, then it is never published.
- **Trace:** FR3.4.

## Epic US4 — Owner approval queue and permissions (FR4)

### US4.1 Owner approves each public content item before publishing
- **Story:** As the Owner, I want every public content proposal queued with preview and reasoning and approved by me per item bound to its exact version/hash, so that nothing is published without my approval.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US3.2 and US3.4; gates US5.1 publishing.
- **INVEST:** Independent approval action; Valuable — the approval boundary is the core fence; Testable via approval binding and version/hash refusal; Small — one card action; Negotiable on card layout; Estimable from existing ReviewDesk/ApprovalGate.
- **ACs:**
  - AC4.1.1 Given a content proposal is queued, when the owner views it, then the owner sees preview, reasoning, type and Pending status with Approve, Reject and Edit.
  - AC4.1.2 Given the owner approves an item, when approval is recorded, then it is bound to the exact content version and hash as a single-use authorization.
  - AC4.1.3 Given content changes after approval, when publishing is attempted, then publishing is refused and fresh approval is required.
- **Trace:** FR4.1, FR4.2.

### US4.2 Owner configures permission modes for internal actions
- **Story:** As the Owner, I want to set one of four permission modes for internal actions in Settings and have scope, decision, timestamp and expiry recorded, so that internal automation stays within bounds and never bypasses public approval.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US1.1; gates internal actions in US2.1, US3.1, US5.2, US7.1 and US9.1.
- **INVEST:** Independent settings story; Valuable — owner control over automation; Testable per mode behaviour; Small — settings form plus mode checks; Negotiable on explanatory copy; Estimable from a new control on the existing `/console/settings` route.
- **ACs:**
  - AC4.2.1 Given the owner opens `/console/settings`, when the owner selects one of No Permission / Ask Every Time / Allow Once / Allow Automatically, then the selection is accepted.
  - AC4.2.2 Given a permission mode is selected, when it is applied, then it applies to internal actions only: research, insights for loop-published posts, drafting, self-evaluation, analysis and playbook updates.
  - AC4.2.3 Given the owner selects a permission mode, when the choice is saved, then the permission scope, owner decision, timestamp and expiry are recorded.
  - AC4.2.4 Given the mode is No Permission, when an internal action is requested, then it is blocked.
  - AC4.2.5 Given the mode is Ask Every Time, when an internal action is requested, then an explicit approval request is recorded and shown as a Queue card before execution.
  - AC4.2.6 Given the mode is Allow Once, when the owner approves one specific execution, then it is consumed once.
  - AC4.2.7 Given the mode is Allow Once and the approval is unused, when 24 hours pass, then the approval expires.
  - AC4.2.8 Given the mode is Allow Automatically, when a bounded internal action runs, then it proceeds only until revoked or the 30-day window ends.
  - AC4.2.9 Given any permission mode, when a public post, public offer, checkout activation or other consequential external action is proposed, then it still requires individual owner approval.
  - AC4.2.10 Given any permission mode, when the system runs, then no automated DMs, public posting or selling occurs.
- **Trace:** FR4.3.

### US4.3 Owner answers Ask Every Time requests as Queue cards
- **Story:** As the Owner, I want Ask Every Time permission requests shown as actionable cards in the existing Queue, so that I can approve or deny each execution while it stays paused.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US4.2 (Ask Every Time mode); uses US1.1 Queue.
- **INVEST:** Independent card flow; Valuable — owner approves each internal execution; Testable via pause/approve/deny/expiry states; Small — one card type; Negotiable on card copy; Estimable as a new component on Queue.
- **ACs:**
  - AC4.3.1 Given an internal action under Ask Every Time, when it is requested, then a permission card appears in the existing Queue screen and the action stays paused until approved or denied.
  - AC4.3.2 Given the permission card, when the owner approves it, then only that specific execution is authorized.
  - AC4.3.3 Given the permission card, when the owner denies it, then the action is cancelled.
  - AC4.3.4 Given the permission card, when the owner approves or denies it, then the requested action, scope, decision, timestamp and outcome are recorded.
  - AC4.3.5 Given the permission card, when 24 hours pass unanswered, then the request expires without running and the expiry is recorded.
- **Trace:** FR4.3, FR1.5.

### US4.4 Owner requests a draft from the Queue
- **Story:** As the Owner, I want a Request Draft control on the existing Queue screen that uses the approved niche, offer and strategy, so that I can get a draft on demand and it still goes through self-evaluation and approval.
- **Priority:** Should Have
- **Dependencies/Relationships:** Depends on US2.2 (accepted offer), US4.2 (permission to draft) and US3.2 (self-evaluation); constrained by US9.1 limits.
- **INVEST:** Independent control; Valuable — on-demand drafting; Testable via draft request and limits; Small — one button on Queue; Negotiable on button label; Estimable from existing U4 runtime.
- **ACs:**
  - AC4.4.1 Given the Queue screen, when the owner clicks Request Draft, then a draft is requested using the approved niche, offer and strategy with no new screen.
  - AC4.4.2 Given a draft is generated from Request Draft, when it completes, then it enters normal self-evaluation and the owner-approval workflow as Pending.
  - AC4.4.3 Given three new post proposals already exist in the rolling seven-day period, when the owner clicks Request Draft, then the request is refused with a plain reason.
- **Trace:** FR9.1, FR1.5.

### US4.5 Owner works accessibly and approves quickly on mobile
- **Story:** As the Owner, I want the console screens to meet the WCAG 2.1 AA baseline and support quick mobile approvals, so that I can review and approve without barriers on any device.
- **Priority:** Must Have
- **Dependencies/Relationships:** Applies across US1.1–US1.4, US4.1, US4.3, US7.1.
- **INVEST:** Independent accessibility/responsive story; Valuable — usable for a non-technical owner; Testable via keyboard, contrast, labels, touch targets and mobile layout; Small — documented checks applied to existing screens; Negotiable on exact layout breakpoints; Estimable from existing console CSS/tests.
- **ACs:**
  - AC4.5.1 Given any console screen, when the owner navigates using only the keyboard, then every function is reachable.
  - AC4.5.2 Given a focused interactive element, when the owner tabs to it, then a visible focus indicator is shown.
  - AC4.5.3 Given any console screen, when the owner tabs through controls, then the order is logical.
  - AC4.5.4 Given any console screen, when text is displayed, then text contrast meets 4.5:1.
  - AC4.5.5 Given any console screen, when controls are displayed, then control contrast meets 3:1.
  - AC4.5.6 Given any console form or control, when it is displayed, then a visible label is present.
  - AC4.5.7 Given any console status, when it is displayed, then status is not shown by colour alone.
  - AC4.5.8 Given any console error, when it is displayed, then the message is plain-language.
  - AC4.5.9 Given a mobile viewport, when interactive controls are shown on any console screen, then touch targets are at least 44x44 px.
  - AC4.5.10 Given a mobile viewport, when the owner opens the Queue, then the owner can approve or reject a proposal quickly from the stacked layout.
  - AC4.5.11 Given the buyer-facing `/go` page, when a buyer navigates with the keyboard, then every function is reachable with a visible focus indicator.
  - AC4.5.12 Given the buyer-facing `/buy/[token]` page, when a buyer navigates with the keyboard, then every function is reachable with a visible focus indicator.
  - AC4.5.13 Given the buyer-facing `/go` and `/buy/[token]` pages, when controls are displayed, then every control has a visible label and screen-reader support.
  - AC4.5.14 Given the buyer-facing `/go` and `/buy/[token]` pages, when text and controls are displayed, then they meet sufficient contrast (text 4.5:1, controls 3:1).
  - AC4.5.15 Given the buyer-facing `/go` and `/buy/[token]` pages, when an error occurs (e.g. invalid code, payment failed), then the error is accessible and plain-language.
  - AC4.5.16 Given the buyer-facing `/go` and `/buy/[token]` pages, when viewed on a mobile viewport, then they are responsive and usable.
  - AC4.5.17 Given accessibility testing runs, when the test suite executes, then both buyer-facing pages `/go` and `/buy/[token]` are included in the accessibility tests.
  - AC4.5.18 Given a mobile viewport on the buyer-facing `/go` page, when interactive controls are shown, then touch targets are at least 44x44 px.
  - AC4.5.19 Given a mobile viewport on the buyer-facing `/buy/[token]` page, when interactive controls are shown, then touch targets are at least 44x44 px.
- **Trace:** NFR6.

## Epic US5 — Publishing and measurement (FR5, NFR2 publish)

### US5.1 System publishes an approved item respecting Instagram API limits
- **Story:** As the Owner, I want an approved item published to Instagram through the Graph API with limit handling and a plain error with retry, so that approved content goes live reliably.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US4.1 (approval), US1.2 (connection), US1.4 (setup gate).
- **INVEST:** Independent publish action; Valuable — puts approved content live; Testable via API-limit and failure paths; Small — one publish flow; Negotiable on retry UX wording; Estimable from existing U5 publication module.
- **ACs:**
  - AC5.1.1 Given an approved item and a connected professional account, when publishing runs, then the media is placed at a public URL.
  - AC5.1.2 Given an approved image item, when publishing runs, then the image is JPEG.
  - AC5.1.3 Given a media container is created for an approved item, when publishing runs, then the container is published within 24 hours.
  - AC5.1.4 Given publishing is about to run, when the daily limit is checked, then the limit is read live via `content_publishing_limit`.
  - AC5.1.5 Given a publishing limit, expired container or API error, when publish fails, then a plain-language failure reason is recorded and shown on the card.
  - AC5.1.6 Given a publish failure is shown, when the card renders, then a retry action is presented.
  - AC5.1.7 Given publish fails, when the failure is handled, then the item stays unpublished.
  - AC5.1.8 Given a provider or scheduler POST arrives at `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick` or `/api/learning/tick` without an Origin header, when the middleware evaluates it, then the request reaches the handler instead of returning 403 (FR5.3 fix).
  - AC5.1.9 Given a Pending proposal, when publishing is attempted, then publishing is refused and the item stays unpublished.
  - AC5.1.10 Given publishing is attempted for an approved proposal, then publishing is permitted only for the exact current version explicitly approved by the owner.
- **Trace:** FR5.1, FR5.3. NFR2.

### US5.2 Owner sees per-post metrics with "not yet measured"
- **Story:** As the Owner, I want reach, saves, clicks and sales per post with missing values shown as "not yet measured", so that I read real evidence and never mistake unknown for zero.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US5.1 (published post) and US1.2 (insights permission).
- **INVEST:** Independent metrics view; Valuable — evidence for decisions; Testable via missing-metric and failure states; Small — one metrics card; Negotiable on metric formatting; Estimable from existing U7 metrics vault.
- **ACs:**
  - AC5.2.1 Given a published post, when metrics are collected, then reach, saves, clicks and sales show with timestamps and only own `/go/[token]` click-outs count as clicks.
  - AC5.2.2 Given a metric is unavailable, when the screen renders, then it shows "not yet measured" and never 0.
  - AC5.2.3 Given metrics fail to load, when the screen renders, then the owner sees the last-updated time and a retry.
  - AC5.2.4 Given a `/go/[token]` click-out occurs, when it is recorded, then it is recorded as click activity only and never creates a sale, payment or revenue record without verified payment evidence.
  - AC5.2.5 Given the Instagram insights permission (`instagram_business_manage_insights`) is not granted or unavailable, when insights collection runs, then it fails clearly showing the missing permission and no metric is fabricated (missing values remain "not yet measured").
- **Trace:** FR5.2.

### US5.3 Buyer referral code attributes sales to the originating post
- **Story:** As the Owner, I want the single permanent bio link to `/go` with a unique per-post referral code displayed in the creative and caption, so that a sale is attributed to the originating post only with a valid code.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US5.1 (published post) and US6.2 (payment with code).
- **INVEST:** Independent attribution flow; Valuable — tells which post sold; Testable via code presence and attributed/unattributed outcomes; Small — code generation + checkout carry; Negotiable on code length; Estimable from existing `/go` and checkout paths.
- **ACs:**
  - AC5.3.1 Given a published post, when it is created, then it has a unique short referral code shown in both its creative and its caption and the CTA tells buyers to use the permanent bio link /go and enter that code.
  - AC5.3.2 Given a buyer visits `/go`, when the page loads, then a buyer-facing landing page appears where the buyer enters a code and proceeds to the offer/checkout (not an automatic redirect).
  - AC5.3.3 Given a buyer enters a valid code on `/go`, when the code is validated before checkout, then the attribution token is carried into the Razorpay order and payment record and the sale is attributed to that post.
  - AC5.3.4 Given a buyer enters an invalid or expired code on `/go`, when the code is validated, then a clear error is shown, attributed checkout is prevented and the buyer may correct the code.
  - AC5.3.5 Given a buyer proceeds with a missing code, when checkout runs, then the sale is marked unattributed and not counted against any post.
  - AC5.3.6 Given no valid code is recorded, when a payment arrives, then the sale is marked unattributed and not counted against any post.
- **Trace:** FR5.2.

### US5.4 Owner's publish and payment handling is idempotent, reconciled and in integer paise
- **Story:** As the Owner, I want publish and payment webhook handling to be idempotent with reconciliation for uncertain outcomes and money in integer paise, so that retries never duplicate posts or sales.
- **Priority:** Must Have
- **Dependencies/Relationships:** Cross-cuts US5.1, US6.2, US6.3 and US8.2.
- **INVEST:** Independent reliability story; Valuable — protects money and publish correctness; Testable via duplicate webhook/uncertain-outcome/rounding cases; Small — three explicit checks; Negotiable on reconciliation wording; Estimable from existing reconcile/ledger modules.
- **ACs:**
  - AC5.4.1 Given the same signed payment webhook is delivered twice, when the second delivery is processed, then no duplicate sale or payment record is created.
  - AC5.4.2 Given a publish outcome is uncertain, when reconciliation runs, then the item is flagged for owner-visible reconciliation or manual review rather than a blind retry.
  - AC5.4.3 Given any amount is stored or computed, when money values are handled, then they use integer paise and never floating point.
  - AC5.4.4 Given a cap check is ambiguous or errors, when the action is attempted, then the system fails closed and blocks model spend and external actions.
  - AC5.4.5 Given a rule-engine error occurs, when the action is attempted, then the system fails closed and blocks model spend and external actions.
  - AC5.4.6 Given the pause or cap state is unreadable or unavailable, when the system checks before acting, then it treats the state as paused, fails closed and makes no model-spend or external action.
  - AC5.4.7 Given a publish operation is prepared, when its operation key is generated, then a stable idempotency/operation key is produced for that publish operation.
  - AC5.4.8 Given the same publish operation is retried with its stable operation key, when the retry runs, then it cannot create a duplicate Instagram post.
  - AC5.4.9 Given a publish outcome is uncertain, when a retry is considered, then the uncertain outcome is reconciled before any retry (never a blind republish).
- **Trace:** NFR2.

## Epic US6 — Payment, delivery and success evidence (FR6)

### US6.1 Buyer sees the public product page
- **Story:** As the Buyer, I want a public product page showing the offer, price and what I get with a Razorpay pay button, so that I can decide and pay quickly.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US2.2 (accepted offer and owner's Publish Offer & Activate Checkout action) and US2.3 (approved file version).
- **INVEST:** Independent buyer page; Valuable — the storefront for the first rupee; Testable via published/unpublished/accessibility states; Small — one page; Negotiable on copy; Estimable from existing `/buy/[token]` route.
- **ACs:**
  - AC6.1.1 Given a Published offer and an approved product file version, when the buyer opens `/buy/[token]`, then the page shows the offer, price (₹99–₹149 band), what the buyer gets and a Razorpay pay CTA.
  - AC6.1.2 Given the offer is Unpublished or no approved file version exists, when the buyer opens the page, then a single "coming soon" page shows with no pay CTA.
  - AC6.1.3 Given the owner has not taken the Publish Offer & Activate Checkout action, when the buyer opens the page, then a single "coming soon" page shows with no pay CTA.
  - AC6.1.4 Given the buyer page, when a keyboard or screen-reader user uses it, then price and action are labelled in text and reachable by keyboard.
- **Trace:** FR6.1, NFR6.

### US6.2 Buyer pays via Razorpay and payment is recorded
- **Story:** As the Buyer, I want to pay via Razorpay and have my payment confirmed by a signed webhook and recorded, so that only real payments count as sales.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US6.1 and US1.3 (Razorpay connection); prerequisite for US6.3 delivery.
- **INVEST:** Independent payment flow; Valuable — the money path; Testable via signed/invalid webhook and pending/refund cases; Small — one webhook + payment record; Negotiable on confirmation copy; Estimable from existing U6 commerce webhook.
- **ACs:**
  - AC6.2.1 Given a completed Razorpay payment, when the signed raw-body webhook is received, then a verified paid transaction (payment record: amount, date, offer, post code if valid) is stored; a sale is not recorded as completed yet.
  - AC6.2.2 Given an unsigned or invalid webhook, when it arrives, then nothing is recorded as a paid transaction and the request is rejected safely.
  - AC6.2.3 Given a pending or failed payment, when status is processed, then nothing is recorded as a paid transaction or sale.
  - AC6.2.4 Given a refund or chargeback, when it is processed, then that transaction is invalidated as success evidence.
  - AC6.2.5 Given a payment with no confirmed delivery, when sale status is evaluated, then the payment alone is never recorded as a completed sale or revenue success.
  - AC6.2.6 Given a verified paid transaction, when a sale is counted as verified, then it requires successful delivery confirmation, valid post/referral-code attribution (a valid code associated with a published post carried in the payment) and the owner confirmations.
  - AC6.2.7 Given a payment with missing, invalid or untraceable referral-code attribution, when the first-rupee milestone is evaluated, then the transaction cannot count toward the first-rupee milestone even if payment and delivery succeed.
- **Trace:** FR6.2, FR6.4.

### US6.3 Buyer receives the download link and delivery is confirmed
- **Story:** As the Buyer, I want an on-page download link for the approved PDF/template with expiry/download limits and a retry if delivery fails, so that I receive what I paid for.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US6.2 (recorded payment) and US2.3 (approved file version).
- **INVEST:** Independent delivery flow; Valuable — fulfils the purchase; Testable via download, pending and failure states; Small — one success/failure state; Negotiable on delivery copy; Estimable from existing media delivery grants.
- **ACs:**
  - AC6.3.1 Given payment succeeded, when the buyer reaches the success state, then an on-page download link for the approved product version appears with expiry and download limits (existing delivery grants).
  - AC6.3.2 Given the buyer opens or downloads the file, when the download completes, then delivery confirmation is recorded.
  - AC6.3.3 Given the buyer has not yet opened or downloaded the file, when the owner views delivery status, then delivery is shown as pending, not recorded.
  - AC6.3.4 Given payment succeeded but delivery failed, when the buyer sees the state, then a plain message and Retry appear and the owner sees a "Payment received - delivery failed" alert with [Retry delivery] on Published & Metrics.
- **Trace:** FR6.3, FR6.4.

### US6.4 Owner confirms stranger/loop evidence inside 30 days
- **Story:** As the Owner, I want to confirm on Published & Metrics inside the 30-day window that the payer is a stranger and the payment came through this Instagram loop, so that verified first-rupee success has complete evidence.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US6.2 and US6.3; part of US7.2 verdict.
- **INVEST:** Independent confirmation action; Valuable — the milestone's success evidence; Testable via complete/negative/late/refund cases; Small — one evidence block; Negotiable on checkbox wording; Estimable from existing metrics/payment records.
- **ACs:**
  - AC6.4.1 Given a payment and delivery inside 30 days of the first published post, when the owner ticks stranger + loop checkboxes and confirms inside the window, then the three-part evidence (payment record, delivery confirmation, owner confirmation) is complete.
  - AC6.4.2 Given the evidence record, when the owner views Published & Metrics, then the record displays the timing of each evidence item against the 30-day window.
  - AC6.4.3 Given the owner records a negative confirmation, when it is saved, then the reason (known payer, or purchase not originating from this loop) is recorded and it is not success.
  - AC6.4.4 Given the 30-day deadline passes with missing or incomplete evidence, when the verdict is produced, then no verified first-rupee success is recorded.
  - AC6.4.5 Given a late positive confirmation is attempted after the verdict, when it is submitted, then it cannot convert the verdict into success.
  - AC6.4.6 Given the deadline passes with a payment but pending delivery, when the verdict is produced, then the buyer's outstanding delivery obligation is still fulfilled.
- **Trace:** FR6.4, FR7.2.

## Epic US7 — Evidence-based change and playbook (FR7)

### US7.1 Owner gets one suggestion and Accepts or Skips it
- **Story:** As the Owner, I want one evidence-based suggestion in the single suggestion slot and to Accept or Skip it, so that at most one change is made per 30-day window.
- **Priority:** Should Have
- **Dependencies/Relationships:** Depends on US5.2 (measured performance).
- **INVEST:** Independent suggestion slot; Valuable — evidence-based improvement; Testable via Accept/Skip/slot closure; Small — one slot on Published & Metrics; Negotiable on wording; Estimable from existing U7 experiment/plan-change modules.
- **ACs:**
  - AC7.1.1 Given measured performance identifies an actionable improvement, when a suggestion is raised, then it appears in the single suggestion slot on Published & Metrics with Accept and Skip.
  - AC7.1.2 Given the owner clicks Accept, when the decision is saved, then the internal change is recorded and applies to subsequent draft proposals (bounded to content strategy, campaign briefs, drafting prompts and content cadence within three posts per rolling seven days).
  - AC7.1.3 Given the owner clicks Accept, when the change is applied, then it never changes niche, offer, price, approved product file, permissions, spending caps, connected account, platform scope or public content.
  - AC7.1.4 Given the owner clicks Skip, when the decision is saved, then the rejection is recorded without applying any change.
  - AC7.1.5 Given the single suggestion is Accepted or Skipped, when the window continues, then the slot stays closed for the remainder of the 30-day experiment and is only reused to show the final verdict.
  - AC7.1.6 Given a suggestion appears in the single slot, when it is displayed, then it shows its supporting evidence, source metrics, reasoning and expected outcome before Accept or Skip is chosen.
- **Trace:** FR7.1.

### US7.2 Owner sees the 30-day verdict in the same suggestion slot
- **Story:** As the Owner, I want the 30-day verdict shown in the same single suggestion slot, covering no sale and incomplete evidence, so that the end of the attempt is clear and no new cycle starts without my authorization.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US6.4 evidence and US7.1 slot; uses US9.1 deadline check.
- **INVEST:** Independent verdict display; Valuable — closes the 30-day experiment honestly; Testable via no-sale and incomplete-evidence cases; Small — one slot/state; Negotiable on verdict wording; Estimable from existing U7 weekly/experiment views.
- **ACs:**
  - AC7.2.1 Given 30 days pass without a verified sale, when the verdict is due, then the verdict message, evidence summary and one suggested change appear in the same single slot and replace what it showed.
  - AC7.2.2 Given a payment exists with incomplete evidence (pending delivery, missing owner confirmation, or outside 30 days), when the verdict is produced, then it records Evidence Pending / no verified first-rupee success, not success.
  - AC7.2.3 Given the verdict with Accept, when the owner accepts, then a next-cycle plan is recorded without automatically restarting the experiment or publishing anything.
  - AC7.2.4 Given the verdict with Skip, when the owner skips, then the decision is recorded with no change applied.
  - AC7.2.5 Given a verdict has been produced, when a new cycle is proposed, then it requires explicit owner authorization before anything restarts.
- **Trace:** FR7.2.

### US7.3 Owner reads the playbook record
- **Story:** As the Owner, I want a read-only playbook recording decisions with their evidence, the next experiment and persistence across iterations, so that what was learned is kept.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US6.4, US7.1 and US7.2 (information sources).
- **INVEST:** Independent read view; Valuable — retained learning; Testable via entries, next-experiment, empty and persistence cases; Small — one read-only screen; Negotiable on entry layout; Estimable from existing U7 playbook views.
- **ACs:**
  - AC7.3.1 Given decisions, payments, deliveries, owner confirmations and suggestions exist, when the owner opens the Playbook, then each entry shows the decision, evidence and timestamp, read-only.
  - AC7.3.2 Given the loop runs iterations, when previous entries exist, then a next-experiment entry is recorded and the prior playbook entries persist across iterations.
  - AC7.3.3 Given no entries yet, when the owner opens the Playbook, then it shows "Nothing recorded yet".
  - AC7.3.4 Given version one, when the owner views the Playbook, then no Export action is present.
- **Trace:** FR7.3.

## Epic US8 — Cost guardrails and caps (FR8)

### US8.1 Owner sees and hits the daily and lifetime caps correctly
- **Story:** As the Owner, I want the Dashboard to show the ₹10/day and ₹500 lifetime model caps with clear behaviour when each is reached, so that spend can never exceed the fences.
- **Priority:** Must Have
- **Dependencies/Relationships:** Depends on US8.2; visible on US1.3/Dashboard.
- **INVEST:** Independent cap display/behaviour; Valuable — protects the budget fence; Testable via daily/lifetime/unknown cases; Small — one Dashboard banner + two messages; Negotiable on banner wording; Estimable from existing ledger caps view.
- **ACs:**
  - AC8.1.1 Given model spend reaches the ₹10/day cap, when the Dashboard renders, then the banner says the loop is paused until tomorrow.
  - AC8.1.2 Given the daily cap is evaluated, when the spending day is computed, then the day uses the IST calendar date and resets at midnight Asia/Kolkata regardless of server timezone.
  - AC8.1.3 Given model spend reaches the ₹500 lifetime cap, when the Dashboard renders, then the banner says the loop stops.
  - AC8.1.4 Given the ₹500 lifetime cap is reached, when further spend is considered, then the cap never resets and cannot be raised.
  - AC8.1.5 Given spend is unknown, when the Dashboard renders, then it shows "unknown" and never ₹0.
  - AC8.1.6 Given version one, when the product runs, then no paid ads, paid services or recurring fees are introduced.
  - AC8.1.7 Given the cap-reached banner is rendered, when Queue, Settings or any other screen is rendered, then no duplicate cap banner appears there (the dashboard is the exclusive host of the cap-reached banner).
- **Trace:** FR8.1.

### US8.2 Ledger enforces caps before provider calls
- **Story:** As the Owner, I want the existing ledger to reserve, settle and release spend before any provider call and show cap progress, so that caps hold even on ambiguity.
- **Priority:** Must Have
- **Dependencies/Relationships:** Cross-cuts US3.1, US9.1; feeds US8.1 display.
- **INVEST:** Independent ledger enforcement; Valuable — no overspend; Testable via reserve/refuse/settle/release cases; Small — existing ledger checks; Negotiable on exception wording; Estimable from existing U2 ledger.
- **ACs:**
  - AC8.2.1 Given a model call is about to run, when the ledger reserve would exceed either cap, then the call is refused.
  - AC8.2.2 Given a model call succeeds or fails, when settlement or release completes, then the caps view updates and is visible on the Dashboard.
  - AC8.2.3 Given an ambiguous outcome, when the ledger evaluates it, then the caps hold (fail closed) and the exception is recorded.
- **Trace:** FR8.2, NFR2.

## Epic US9 — Daily operating cycle (FR9)

### US9.1 System runs the daily 09:00 IST cycle without publishing
- **Story:** As the Owner, I want the scheduler to run once daily at 09:00 IST to check integrations, permissions and caps, collect insights, update performance, draft proposals to the ~3/week target and check the 30-day deadline, so that the loop runs itself within my fences.
- **Priority:** Should Have
- **Dependencies/Relationships:** Depends on US1.2 (including successful `instagram_business_manage_insights` permission), US1.3, US4.2, US2.2, US5.1, US5.2, US7.2.
- **INVEST:** Independent scheduled job; Valuable — automates daily operation; Testable via run actions and limits; Small — one daily orchestration entry point; Negotiable on run order details; Estimable from existing tick handlers.
- **ACs:**
  - AC9.1.1 Given 09:00 IST, when the daily run starts, then it checks integrations, permissions, model spend limits and pending work.
  - AC9.1.2 Given the daily run checks pass and the Instagram insights permission is granted, when it collects insights, then it collects available Instagram insights for loop-published posts and updates performance records.
  - AC9.1.3 Given the daily run evaluates performance, when it finds an actionable improvement, then it may raise a suggestion within the single suggestion slot rules (US7.1).
  - AC9.1.4 Given drafting is needed, when the daily run drafts, then it drafts only as needed for ~3 posts a week and never exceeds 3 new post proposals in a rolling seven-day period.
  - AC9.1.5 Given owner-requested drafting occurs, when it runs, then it follows the same limit of never more than 3 new post proposals in a rolling seven-day period.
  - AC9.1.6 Given the 30-day deadline, when the daily run checks it, then it generates the verdict when due (US7.2).
  - AC9.1.7 Given any scheduled action, when it runs, then it respects permissions.
  - AC9.1.8 Given any scheduled action, when it runs, then it respects the ₹10/day and ₹500 lifetime caps.
  - AC9.1.9 Given any scheduled action, when it runs, then it respects owner approval requirements.
  - AC9.1.10 Given any scheduled run, when it completes, then it never publishes content or activates an offer automatically.
  - AC9.1.11 Given the scheduler is configured, when its daily trigger fires, then the scheduler itself triggers exactly one daily run at 09:00 IST using the Asia/Kolkata time zone.
  - AC9.1.12 Given the Instagram insights permission (`instagram_business_manage_insights`) is not granted or unavailable, when the daily run attempts to collect insights, then it records the missing permission, collects no metrics and never fabricates metrics.
- **Trace:** FR9.1, FR9.2, FR9.3, FR7.2.
