# Domain Design — Questions

## Sources

- [requirements] `inception/requirements-analysis/requirements.md` (FR1–FR9, NFR1–NFR7)
- [stories] `inception/user-stories/stories.md` (US1–US9), `personas.md`
- [architecture] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/architecture.md`
- [component-inventory] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/component-inventory.md`
- [practices] `inception/practices-discovery/team-practices.md`
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`, `design-system-mapping.md`

## Q1. [Architect] How should the new first-rupee loop capabilities integrate with the existing components?

- A. Extend the existing project-scoped u1–u9 units and add only thin new domain components where no current owner exists; reuse U1 foundation/audit/session, U2 Ledger/ProviderHub/Jobs/MediaStore, U3 Brain research/decisions, U4 Content ReviewDesk/ApprovalGate, U5 Instagram publish/insights, U6 Commerce offers/checkout/webhooks/delivery, U7 Learning metrics/playbook, U8 Console, U9 Operations; fix only the scan-flagged middleware gap
- B. Build a separate parallel vertical module for the entire first-rupee loop and leave u1–u9 unchanged except minimal fixes
- C. Rewrite legacy and new stacks into one unified stack before adding the loop
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Extend the existing project-scoped u1–u9 units and add only thin new domain components where no current owner exists; reuse U1 foundation/audit/session, U2 Ledger/ProviderHub/Jobs/MediaStore, U3 Brain research/decisions, U4 Content ReviewDesk/ApprovalGate, U5 Instagram publish/insights, U6 Commerce offers/checkout/webhooks/delivery, U7 Learning metrics/playbook, U8 Console, U9 Operations; fix only the scan-flagged middleware gap (2026-12-18T08:23:00Z)

## Q2. [Architect] Which component owns the offer publication state and checkout activation?

- A. U6 Commerce owns `Offer` (including `Published`/`Unpublished` state, price, approved product-file reference) and checkout activation; the explicit owner actions "Publish Offer & Activate Checkout" / "Unpublish Offer & Disable Checkout" are audited owner-authorized commands in U6 (through U4 ApprovalGate/single-use authorization or equivalent owner-decision record), and the buyer page reads U6 state; U8 Console renders the actions on Research & Offer
- B. U4 Content owns offer publication state and checkout activation
- C. A new OfferLifecycle component outside u1–u9 owns it
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. U6 Commerce owns Offer (including Published/Unpublished state, price, approved product-file reference) and checkout activation; the explicit owner actions "Publish Offer & Activate Checkout" / "Unpublish Offer & Disable Checkout" are audited owner-authorized commands in U6; the buyer page reads U6 state; U8 Console renders the actions on Research & Offer (2026-12-18T08:23:00Z)

## Q3. [Architect] Which component owns product-file versioning and approval?

- A. U6 Commerce owns `ProductFileVersion` metadata and approval state (version, approved timestamp, approved reference); U2 MediaStore stores the private file bytes; checkout and delivery grants reference the approved version; U8 Studio renders upload/approval; existing grants keep their referenced version
- B. U2 MediaStore owns the approval state and version history
- C. A new ProductFile component outside u1–u9 owns it
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. U6 Commerce owns ProductFileVersion metadata and approval state (version, approved timestamp, approved reference); U2 MediaStore stores the private file bytes; checkout and delivery grants reference the approved version; U8 Studio renders upload/approval; existing grants keep their referenced version (2026-12-18T08:23:00Z)

## Q4. [Architect] Which component owns per-post referral codes and attribution?

- A. U4 Content owns the per-post `ReferralCode` generated with the content proposal so the code appears in the caption/creative before owner approval; U5 Instagram publishes the code-bearing item; U6 Commerce owns referral-code validation, `/go` code entry and `/go/[token]` click-out recording, carrying the attribution token into the Razorpay order and payment record, and marking unattributed sales; U8 Console surfaces code and metrics
- B. U5 Instagram owns referral-code generation and attribution
- C. A new Referral component outside u1–u9 owns codes, `/go` and attribution
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. U4 Content owns the per-post ReferralCode generated with the content proposal so the code appears in caption/creative before owner approval; U5 Instagram publishes the code-bearing item; U6 Commerce owns referral-code validation, /go code entry and /go/[token] click-out recording, carrying the attribution token into the Razorpay order and payment record, and marking unattributed sales; U8 Console surfaces code and metrics (2026-12-18T08:23:00Z)

## Q5. [Architect] Which component owns the first-rupee evidence record and verified-sale verdict?

- A. U6 Commerce owns `FirstRupeeEvidence` and verified-sale determination (payment record + delivery confirmation + valid post/referral-code attribution + owner stranger/loop confirmation inside the 30-day window); payment alone is only a paid transaction; U6 emits evidence facts to U7 Learning, whose Playbook surfaces the record/verdict read-only
- B. U7 Learning owns the first-rupee evidence record and verdict by reading U6 payment/delivery data directly
- C. A new FirstRupeeEvidence component outside u1–u9 owns it
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. U6 Commerce owns FirstRupeeEvidence and verified-sale determination (payment record + delivery confirmation + valid post/referral-code attribution + owner stranger/loop confirmation inside the 30-day window); payment alone is only a paid transaction; U6 emits evidence facts to U7 Learning, whose Playbook surfaces the record/verdict read-only (2026-12-18T08:23:00Z)

## Q6. [Architect] Which component owns the daily 09:00 IST cycle and fail-closed cap/pause gate?

- A. A thin new `DailyCycleOrchestrator` component (invoked by a dedicated scheduler credential at exactly 09:00 IST using the Asia/Kolkata time zone) coordinates the once-daily run: checks integrations/permissions/caps, calls U5 insights, U7 suggestion/verdict, U4 drafting limits; U2 Ledger remains the single money gate (reserve/settle/release, ₹10/day IST and ₹500 lifetime caps) and exposes fail-closed cap/pause state; it never publishes content or activates an offer automatically
- B. Extend the legacy `clock/tick.ts` daily run as the owner of the daily cycle
- C. Let U5/U6/U7 ticks run independently at 09:00 IST with no orchestrator
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. A thin new DailyCycleOrchestrator component (invoked by a dedicated scheduler credential at exactly 09:00 IST using the Asia/Kolkata time zone) coordinates the once-daily run: checks integrations/permissions/caps, calls U5 insights, U7 suggestion/verdict, U4 drafting limits; U2 Ledger remains the single money gate (reserve/settle/release, ₹10/day IST and ₹500 lifetime caps) and exposes fail-closed cap/pause state; it never publishes content or activates an offer automatically (2026-12-18T08:23:00Z)

## Q7. [Architect] How should the UI components be structured in the domain model?

- A. Extend the existing U8 Console views/islands and legacy buyer/sign-in pages with only the named new components in refined mockups (`OfferDecisionCard`, `PublishOfferDialog`, `UnpublishOfferDialog`, `ProductFileVersionPanel`, `PermissionModeForm`, `SetupChecklistCard`, `SetupProgress`, `ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `PermissionRequestCard`, `RequestDraftButton`, `PublishFailureCard`, `CapReachedBanner`, `MetricsCard`, `SuggestionSlot`, `VerdictPanel`, `EvidenceConfirmationPanel`, `DeliveryFailureAlert`, `PlaybookEntry`, `ReferralEntryForm`, buyer-page states); no new UI framework or component library
- B. Build a new standalone UI application for the owner console and buyer pages
- C. Reuse legacy screens (`/queue`, `/settings`) as the primary UI instead of `/console/**`
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Extend the existing U8 Console views/islands and legacy buyer/sign-in pages with only the named new components in refined mockups (`OfferDecisionCard`, `PublishOfferDialog`, `UnpublishOfferDialog`, `ProductFileVersionPanel`, `PermissionModeForm`, `SetupChecklistCard`, `SetupProgress`, `ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `PermissionRequestCard`, `RequestDraftButton`, `PublishFailureCard`, `CapReachedBanner`, `MetricsCard`, `SuggestionSlot`, `VerdictPanel`, `EvidenceConfirmationPanel`, `DeliveryFailureAlert`, `PlaybookEntry`, `ReferralEntryForm`, buyer-page states); no new UI framework or component library (2026-12-18T08:23:00Z)

## Consolidated Summary Confirmation

- Integration and boundaries (Q1): owner chose A — extend existing project-scoped u1–u9 units and add only thin new domain components where no current owner exists; reuse all existing capabilities; fix only the scan-flagged middleware gap.
- Offer publication and checkout activation (Q2): owner chose A — U6 Commerce owns `Offer` (`Published`/`Unpublished`, price, approved product-file reference) and checkout activation; explicit audited owner-authorized commands in U6; U8 Console renders the actions on Research & Offer.
- Product-file versioning (Q3): owner chose A — U6 Commerce owns `ProductFileVersion` metadata/approval state; U2 MediaStore stores private bytes; checkout and delivery grants reference the approved version; U8 Studio renders upload/approval; existing grants keep their referenced version.
- Referral codes and attribution (Q4): owner chose A — U4 Content owns per-post `ReferralCode`; U5 Instagram publishes the code-bearing item; U6 Commerce owns validation, `/go` code entry, `/go/[token]` click-out recording, token carry into Razorpay order/payment record, and unattributed sales; U8 surfaces code and metrics.
- First-rupee evidence and verified sale (Q5): owner chose A — U6 Commerce owns `FirstRupeeEvidence` and verified-sale determination; payment alone is only a paid transaction; U6 emits evidence facts to U7 Learning whose Playbook surfaces the record/verdict read-only.
- Daily cycle and fail-closed cap/pause gate (Q6): owner chose A — thin new `DailyCycleOrchestrator` invoked by a dedicated scheduler credential at exactly 09:00 IST (Asia/Kolkata) coordinates checks/insights/suggestion/verdict/draft limits; U2 Ledger remains the single money gate exposing fail-closed cap/pause state; never publishes or activates an offer automatically.
- UI component structure (Q7): owner chose A — extend existing U8 Console views/islands and legacy buyer/sign-in pages with only the named new components from refined mockups; no new UI framework or component library.

- Looks correct
- Request changes

[Answer]: Looks correct

