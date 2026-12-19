# Domain Design — Component Catalogue

## Sources

- [requirements] `inception/requirements-analysis/requirements.md` (FR1–FR9, NFR1–NFR7)
- [stories] `inception/user-stories/stories.md` (US1–US9)
- [architecture] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/architecture.md`
- [component-inventory] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/component-inventory.md`
- [practices] `inception/practices-discovery/team-practices.md`
- [questions] `inception/domain-design/domain-design-questions.md` (Q1–Q7 all answered A, summary confirmed)

## Part A — Machine-readable component catalogue

```yaml
components:
  - name: Foundation
    summary: Project tenancy, owner session authority, audit trail, secret sealing and connection binding (existing u1 foundation)
    behaviour: >
      Verifies the single owner's signed session and rejects unauthenticated or cross-origin
      console writes; enforces project scoping through a branded project scope; stores provider
      keys and Instagram tokens sealed with AES-256-GCM; records one append-only audit entry
      (actor, action, affected resource, timestamp, outcome, no secrets) in the same transaction
      as every mutation; keeps Instagram connection binding and lifecycle state; owns the
      recovery snapshot helper. There is no sign-up or second-owner-account creation path.
      When the owner disconnects Instagram or access/token is revoked, Foundation immediately
      and permanently deletes the stored Instagram access token from SecretRecord, triggered by
      InstagramChannel during disconnection/revocation with deletion completion confirmed, and
      records an audit entry for the event without logging the token (AC1.5.3/NFR1).
      Owns the permission-mode subsystem for internal, non-public actions only: the four
      modes No Permission (blocked) / Ask Every Time (explicit owner approval per execution,
      shown as an actionable Queue card; action paused until approved or denied; unanswered
      requests expire after 24 hours) / Allow Once (one specific execution consumed once and
      expiring after 24 hours if unused) / Allow Automatically (bounded internal actions until
      revoked or the 30-day window ends); records permission scope, owner decision, timestamp
      and expiry, and exposes the permission check used by every component whose internal
      actions are gated. No permission mode can bypass individual owner approval for public
      posts, public offers, checkout activation or other consequential external actions. Also
      owns the edge request boundary: owner-originated console writes require valid owner
      session + same-origin; provider webhooks verify provider signatures; scheduled ticks
      require a dedicated scheduler credential; fixes the scan-flagged middleware PUBLIC_API
      gap for `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick` and
      `/api/learning/tick` so those machine calls reach handlers without an Origin header
      while owner console writes stay protected; rejects unauthenticated requests; never logs
      secrets.
    responsibilities:
      - Owner session verification and single-owner account boundary
      - Project tenancy scope and lifecycle state
      - Append-only audit logging for every owner action and decision
      - Encrypted secret storage and Instagram connection binding
      - Immediate permanent deletion of the stored Instagram access token from SecretRecord on owner disconnection or token revocation, triggered by InstagramChannel with completion confirmed and audit without logging the token
      - Permission-mode settings, Ask Every Time requests, Allow Once grants, Allow Automatically windows and enforcement checks
      - Edge request-origin/session boundary contract and the PUBLIC_API middleware exemption fix
      - Recovery snapshot import/export
    depends_on: []
    dependents:
      - component: Runtime
        interaction: reads project scope, audit writer and secret store
      - component: Brain
        interaction: checks permission-mode/request/grants before internal research reasoning; reads project scope, owner session and audit writer
      - component: ContentStudio
        interaction: checks permission-mode/request/grants before internal drafting and self-evaluation; reads project scope, owner session and audit writer
      - component: InstagramChannel
        interaction: reads connection binding, secret store, project scope and audit writer; checks permission mode before insights collection
      - component: Commerce
        interaction: reads owner session, project scope, audit writer and delivery secret references; checks retention/erasure rules and owner approval boundaries
      - component: Learning
        interaction: checks permission-mode/request/grants before internal analysis and playbook updates; reads project scope and audit writer
      - component: Console
        interaction: verifies console owner session, reads projects for the console shell and renders permission settings/requests via the permission-mode subsystem
      - component: Operations
        interaction: writes audit entries and reads readiness/project data
      - component: DailyCycleOrchestrator
        interaction: reads project list, permission-mode/request state and writes audit entries for daily runs
    external_dependencies:
      - name: PostgreSQL / PGlite
        kind: database
        purpose: Stores project, owner_session, audit_entry, secret and connection records
    entities:
      - name: Project
        identifier: projectId
        attributes: [name, lifecycleState, createdAt, updatedAt]
        references: []
      - name: OwnerSession
        identifier: sessionId
        attributes: [ownerId, projectId, issuedAt, expiresAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each session belongs to one project context
      - name: AuditEntry
        identifier: auditEntryId
        attributes: [actor, action, resource, timestamp, outcome]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each audit entry is recorded within one project
      - name: SecretRecord
        identifier: secretId
        attributes: [provider, sealedValue, keyVersion, updatedAt]
        references: []
      - name: InstagramConnection
        identifier: connectionId
        attributes: [providerAccountId, status, tokenSecretRef, needsReauthorisation, connectedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each connection belongs to one project
          - entity: SecretRecord
            owned_by: Foundation
            relationship: the Instagram token is stored in the sealed secret record
      - name: PermissionModeSetting
        identifier: permissionSettingId
        attributes: [projectId, mode, scope, decidedBy, decidedAt, expiresAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each permission-mode setting belongs to one project
      - name: PermissionRequest
        identifier: permissionRequestId
        attributes: [projectId, action, scope, status, requestedAt, expiresAt, decidedAt, outcome]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each Ask Every Time permission request belongs to one project
      - name: PermissionGrant
        identifier: permissionGrantId
        attributes: [projectId, action, scope, mode, consumedAt, expiresAt, revokedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each permission grant belongs to one project
          - entity: PermissionRequest
            owned_by: Foundation
            relationship: a grant may fulfil one Ask Every Time permission request

  - name: Runtime
    summary: Money gate, provider calls, durable jobs and private media storage (existing u2 runtime)
    behaviour: >
      The Ledger is the single money gate: every model-provider call reserves against the
      ₹10/day IST-day cap and ₹500 lifetime cap before dispatch, then settles or releases with
      proof; ambiguous/error/unreadable cap or pause state fails closed (treated as paused,
      no model spend or external action) and exposes the cap/pause state read model; caps use
      the IST calendar date for the daily reset; integer paise only. ProviderHub is the only
      provider caller (key only in Authorization header, quality-first selection, no silent
      fallback). The job runner claims durable jobs with leases; MediaStore stores private
      media and issues delivery grants. No silent failures; recoverable errors retry/fallback,
      fatal errors fail fast with closed error codes.
    responsibilities:
      - Reserve/settle/release model spend against daily and lifetime caps
      - Fail-closed cap and pause state read model
      - Provider selection/dispatch through ProviderHub
      - Durable job storage and bounded job drain
      - Private media storage and signed delivery grants
      - Reconciliation support for uncertain provider/publish outcomes
    depends_on:
      - component: Foundation
        interaction: reads project scope, audit writer and secret store
        style: sync
    dependents:
      - component: Brain
        interaction: requests provider completions and durable work
      - component: ContentStudio
        interaction: stores rendered media, enqueues render jobs and requests evaluation completions
      - component: InstagramChannel
        interaction: stores media, runs publish jobs and reserves/spends through the provider gate where needed
      - component: Commerce
        interaction: stores private product files, issues delivery grants and drains commerce jobs
      - component: Console
        interaction: reads caps view, provider operations and job status for console views
      - component: DailyCycleOrchestrator
        interaction: reads fail-closed cap/pause state before and during the daily run
    external_dependencies:
      - name: Model provider APIs (OpenAI / OpenRouter / generic)
        kind: third-party-api
        purpose: Reasoning/search completions through ProviderHub only
      - name: Private object storage (Supabase Storage / R2 / local)
        kind: object-store
        purpose: Stores rendered content, product files and backups under project prefixes
    entities:
      - name: SpendReservation
        identifier: reservationId
        attributes: [projectId, providerOperation, amountPaise, capWindow, state, reservedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each reservation belongs to one project
      - name: PauseState
        identifier: pauseId
        attributes: [projectId, paused, reason, updatedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each pause/cap gate state belongs to one project
      - name: MediaObject
        identifier: mediaObjectId
        attributes: [projectId, storageKey, contentType, byteSize, createdAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each stored media object belongs to one project
      - name: JobRecord
        identifier: jobId
        attributes: [projectId, kind, state, attempts, runAfter, completedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each durable job belongs to one project

  - name: Brain
    summary: Sourced research, strategy/offer reasoning and decision records (existing u3 brain)
    behaviour: >
      Produces cited research with source links and dates; drops claims without an allowed
      source and marks unknowns rather than fabricating numbers or revenue; produces the offer
      proposal reasoning and strategy; supports grounded owner questions; keeps immutable
      decision records and at most one proposed change. All model calls go through Runtime
      ProviderHub and every mutation is audited in the same transaction.
    responsibilities:
      - Sourced research reports with real citations and dates
      - Offer/strategy reasoning and cited proposal inputs
      - Grounded owner questions over latest research, strategy and measured metrics
      - Immutable decision records and single proposed change storage
    depends_on:
      - component: Runtime
        interaction: requests sourced search/reasoning completions through ProviderHub
        style: sync
      - component: Foundation
        interaction: reads project scope, owner session and writes audit entries; checks permission-mode/request/grants before internal research actions
        style: sync
    dependents:
      - component: Console
        interaction: renders research reports, strategy, answers and decision records
      - component: Learning
        interaction: reads decision records for weekly analysis and plan-change proposals
    external_dependencies: []
    entities:
      - name: ResearchReport
        identifier: reportId
        attributes: [projectId, niche, sources, claims, createdAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each research report belongs to one project
      - name: StrategyBrief
        identifier: strategyId
        attributes: [projectId, offerDirection, reasoning, sourceRefs, createdAt]
        references:
          - entity: ResearchReport
            owned_by: Brain
            relationship: each strategy is grounded in one research report
          - entity: Project
            owned_by: Foundation
            relationship: each strategy belongs to one project
      - name: DecisionRecord
        identifier: decisionId
        attributes: [projectId, source, evidence, proposedChange, createdAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each decision belongs to one project

  - name: ContentStudio
    summary: Content proposal lifecycle, referral codes, rendering, self-evaluation, ReviewDesk and ApprovalGate (existing u4 content)
    behaviour: >
      Creates content proposals only (static image, carousel, simple/silent reel; no replies,
      comments, DMs or audio/motion video); attaches a unique short ReferralCode to each
      proposal so the code appears in its creative and caption before approval; renders previews;
      self-evaluates every draft against owner rules R1–R7 and quality checks before Queue
      entry, failing closed and refusing failing drafts (failed checks recorded, correction or
      regeneration allowed); ReviewDesk handles approval/edit/reject with exact version+hash
      binding and single-use ApprovalGate authorization; editing invalidates previous approval;
      daily draft creation enforces the rolling seven-day cap of at most 3 new post proposals;
      records audit entries for edits/decisions.
    responsibilities:
      - Content proposal creation and version/hash management
      - Per-proposal unique ReferralCode generation and embedding in creative/caption
      - Preview rendering orchestration via Runtime
      - Self-evaluation against R1–R7 and quality checks (fail closed)
      - Owner approval queue states: Pending, Approved, Publishing, Published, Rejected, Publish failed
      - Edit/reject workflows and approval invalidation on edit
      - Rolling seven-day drafting limit (max 3 new post proposals)
    depends_on:
      - component: Runtime
        interaction: requests evaluation completions, stores rendered media and enqueues render jobs
        style: sync
      - component: Foundation
        interaction: reads project scope, owner session and writes audit entries; checks permission-mode/request/grants before internal drafting and self-evaluation
        style: sync
    dependents:
      - component: InstagramChannel
        interaction: reads approved version/hash, consumes ApprovalGate authorization and reads referral code for publication
      - component: Commerce
        interaction: consumes ApprovalGate authorizations for listings/sales and references approved preview state
      - component: Learning
        interaction: reads content plans and applies approved plan changes through ReviewDesk
      - component: Console
        interaction: renders content proposals, queue states, edit/reject and product-file studio surfaces
      - component: DailyCycleOrchestrator
        interaction: checks remaining drafting allowance before creating daily/owner-requested drafts
    external_dependencies: []
    entities:
      - name: ContentProposal
        identifier: proposalId
        attributes: [projectId, format, caption, mediaRefs, priceNote, status, version, contentHash, evaluationResult, createdAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each proposal belongs to one project
          - entity: MediaObject
            owned_by: Runtime
            relationship: proposal preview media references stored media objects
      - name: ReferralCode
        identifier: code
        attributes: [proposalId, code, embeddedInCaption, embeddedInCreative, createdAt]
        references:
          - entity: ContentProposal
            owned_by: ContentStudio
            relationship: each referral code belongs to one content proposal
      - name: ApprovalAuthorization
        identifier: authorizationId
        attributes: [proposalId, version, contentHash, consumedAt, expiresAt]
        references:
          - entity: ContentProposal
            owned_by: ContentStudio
            relationship: each authorization is bound to one proposal version and content hash

  - name: InstagramChannel
    summary: Instagram Graph publishing, insights collection, connection guard and webhooks (existing u5 instagram)
    behaviour: >
      Only caller of the Instagram Graph API; publishes only an owner-approved exact version
      after consuming the single-use U4 ApprovalGate authorization; places media at a public
      URL, uses JPEG images, publishes the container within 24 hours and reads the daily limit
      live via content_publishing_limit; uses a stable idempotency/operation key per publish
      and reconciles uncertain outcomes before retrying (never blind republish); publishes the
      content with its unique ReferralCode; collects reach/saves/clicks/sales insights only for
      loop-published posts when instagram_business_manage_insights is granted (fails clearly and
      never fabricates metrics when unavailable); stores raw-body HMAC webhook events with
      deterministic dedupe; exposes no DM automation, no historical content reading and no
      auto-replies; all failures produce plain-language reasons and keep items unpublished.
      Before live publish (and before reading the publishing limit), enforces the setup
      readiness gate (AC1.4.3): setup complete, permissions/caps saved and offer accepted
      confirmed via Foundation and Commerce; Instagram publishing requires an accepted offer,
      and the offer may remain Unpublished. If any prerequisite is missing, the publish is
      blocked and the missing prerequisite is shown. On owner disconnection or token
      revocation, InstagramChannel triggers Foundation to immediately and permanently delete
      the stored Instagram access token and confirms deletion completion to the owner.
    responsibilities:
      - Instagram OAuth connection flow (basic, content_publish, manage_insights)
      - Trigger Foundation's immediate permanent deletion of the stored Instagram access token on disconnect/revocation and confirm completion
      - Publish approved content exactly once with idempotency/reconciliation
      - Enforce the pre-publish setup/offer-acceptance readiness gate (AC1.4.3)
      - Read live publishing limit and collect insights for loop-published posts
      - Record per-post metrics and "not yet measured" availability
      - Signed webhook intake and duplicate handling
    depends_on:
      - component: ContentStudio
        interaction: reads approved content version/hash and consumes ApprovalGate authorization
        style: sync
      - component: Runtime
        interaction: stores media, enqueues publish jobs and reserves/publishes through runtime services
        style: sync
      - component: Foundation
        interaction: reads connection binding/sealed token, project scope and writes audit entries; checks permission mode before insights collection
        style: sync
      - component: Commerce
        interaction: reads Offer accepted state (offer may remain Unpublished) and setup readiness before live publish (AC1.4.3 gate)
        style: sync
    dependents:
      - component: Console
        interaction: renders published items, metrics and Instagram connection state
      - component: DailyCycleOrchestrator
        interaction: requests daily insights collection and checks connection/permission state
    external_dependencies:
      - name: Instagram / Meta Graph API
        kind: third-party-api
        purpose: OAuth, content publishing, publishing-limit reads and post insights
    entities:
      - name: Publication
        identifier: publicationId
        attributes: [projectId, proposalId, referralCode, approvedVersion, contentHash, platformPostId, publishStatus, idempotencyKey, failureReason, publishedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each publication belongs to one project
          - entity: ContentProposal
            owned_by: ContentStudio
            relationship: each publication is of one approved content proposal version
          - entity: ReferralCode
            owned_by: ContentStudio
            relationship: each publication carries the proposal's referral code
      - name: InsightSnapshot
        identifier: snapshotId
        attributes: [projectId, publicationId, metric, value, availability, measuredAt]
        references:
          - entity: Publication
            owned_by: InstagramChannel
            relationship: each insight measurement belongs to one published post

  - name: Commerce
    summary: Commerce bounded context — unit implementation ownership per Units Generation (U3 u3-research-offer-studio owns Offer acceptance/publication state and ProductFileVersion metadata/approval; U6 u6-commerce-referral-delivery-evidence owns referral validation, checkout, payments, delivery, privacy/retention and first-rupee evidence)
    behaviour: >
      Authoritative unit ownership resolution (Units Generation): unit U3 u3-research-offer-studio owns
      and implements Offer acceptance/publication state (Published/Unpublished, Publish Offer & Activate
      Checkout / Unpublish Offer & Disable Checkout commands) and ProductFileVersion metadata/approval;
      unit U6 u6-commerce-referral-delivery-evidence owns referral validation, checkout, payment,
      delivery, privacy/retention and first-rupee evidence and consumes U3's Offer/ProductFileVersion
      contracts. This resolves the earlier ADR-002/003 U6-only wording; U3 is the single owner of
      Offer/ProductFileVersion, U6 owns checkout/payment/delivery/evidence.
      Within the Commerce bounded context, owns Offer lifecycle with Published/Unpublished as the only offer states; accepting a
      research offer is an internal decision (offer stays Unpublished); the explicit audited
      owner-authorized commands "Publish Offer & Activate Checkout" (available only when offer
      details and an approved ProductFileVersion exist; requires individual owner approval
      regardless of permission mode) and "Unpublish Offer & Disable Checkout" transition state,
      immediately remove the pay CTA and block new purchases; the buyer page shows the pay CTA
      only for a Published offer with an approved file. Owns ProductFileVersion metadata and
      approval state, private bytes stored in Runtime MediaStore; checkout/delivery grants
      reference the approved version and existing grants keep their earlier version. Owns
      referral-code validation on the /go code-entry page, carries a validated attribution token
      into the Razorpay order and payment record, records /go/[token] click-outs as click
      activity only (never creates a sale/payment/revenue record), and marks missing/invalid/
      untraceable attribution as unattributed/not counted toward the first-rupee milestone.
      Payment webhook verifies signed raw body and records a verified paid transaction only;
      pending/failed/refunded/chargeback never count as success; a verified sale requires
      delivery confirmation + valid attribution + owner stranger/loop confirmation inside the
      30-day window; owns FirstRupeeEvidence and the verified-sale verdict; emits evidence
      facts through the transactional outbox to Learning; owns idempotent webhook/checkout
      handling and integer paise. All writes are audited.
      Enforces the setup readiness gate (AC1.4.3) before checkout/payment activation: setup
      complete, permissions/caps saved, the offer Published via an individually approved
      publication action, and an approved ProductFileVersion must all hold; otherwise
      checkout/payment is blocked and the missing prerequisite is shown. (Instagram publishing
      only requires an accepted offer, which may remain Unpublished; checkout/payment requires
      Published + individual approval + approved file.)
      Owns privacy, retention and erasure (NFR1, AC1.5.4–AC1.5.6): keeps only the V1 data
      inventory (no card/bank details, no unnecessary buyer contact information); after a
      transaction completes, deletes or anonymises operational buyer delivery data 90 days
      after completion; keeps legally required accounting records only for the verified
      statutory period and recorded legal basis; supports the documented and tested manual
      access/erasure process; records audit entries without secrets.
    responsibilities:
      - Offer lifecycle (Published/Unpublished) and owner-authorized publish/unpublish commands
      - ProductFileVersion approval state and approved-version references
      - Referral code validation, attribution token carry and /go/[token] click-out recording
      - Public checkout, signed payment webhook, refunds/chargebacks and paid transaction record
      - Enforce the checkout/payment setup readiness gate (AC1.4.3)
      - Private delivery grants, download limits and delivery confirmation
      - Privacy minimisation, retention/deletion/anonymisation (90-day operational buyer data, statutory accounting retention) and documented manual access/erasure process
      - Owner stranger/loop confirmation and FirstRupeeEvidence verified-sale verdict
      - Transactional fact outbox to Learning and fail-closed money handling
    depends_on:
      - component: ContentStudio
        interaction: consumes ApprovalGate authorizations and reads approved listing/content preview state
        style: sync
      - component: Foundation
        interaction: reads owner session, project scope and writes audit entries; checks permission-mode/request/grants where an internal action applies
        style: sync
      - component: Runtime
        interaction: stores product files, issues delivery grants, uses ledger/outbox and commerce jobs
        style: sync
      - component: Learning
        interaction: enqueues evidence/metrics facts for the C7 metrics projection and playbook
        style: async
    dependents:
      - component: Console
        interaction: renders offer state/actions, product-file versions, payments, delivery and evidence panels
      - component: InstagramChannel
        interaction: reads Offer accepted state (offer may remain Unpublished) and setup readiness before live publish
    external_dependencies:
      - name: Razorpay API
        kind: third-party-api
        purpose: Payment links/checkout and signed payment/refund webhooks
    entities:
      - name: Offer
        identifier: offerId
        attributes: [projectId, title, pricePaise, buyer, state, approvedFileVersionId, acceptedAt, publishedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each offer belongs to one project
          - entity: ProductFileVersion
            owned_by: Commerce
            relationship: a Published offer requires an approved product-file version
      - name: ProductFileVersion
        identifier: productFileVersionId
        attributes: [projectId, offerId, versionNumber, mediaObjectRef, approvedAt, status]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each product-file version belongs to one project
          - entity: Offer
            owned_by: Commerce
            relationship: each product-file version belongs to one offer
          - entity: MediaObject
            owned_by: Runtime
            relationship: the private file bytes are stored as a runtime media object
      - name: ReferralAttribution
        identifier: attributionId
        attributes: [projectId, referralCode, publicationId, paymentId, status, capturedAt]
        references:
          - entity: ReferralCode
            owned_by: ContentStudio
            relationship: attribution validates a content proposal's referral code
          - entity: Publication
            owned_by: InstagramChannel
            relationship: a valid code maps to the published post that carried it
          - entity: PaymentRecord
            owned_by: Commerce
            relationship: the attribution token is carried into one payment record
      - name: ClickOut
        identifier: clickOutId
        attributes: [projectId, publicationId, target, clickedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each click-out belongs to one project
          - entity: Publication
            owned_by: InstagramChannel
            relationship: each click-out references the published post when known
      - name: PaymentRecord
        identifier: paymentId
        attributes: [projectId, offerId, amountPaise, currency, providerRef, status, paidAt, referralAttributionId]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each payment record belongs to one project
          - entity: Offer
            owned_by: Commerce
            relationship: each payment record is for one offer
          - entity: ReferralAttribution
            owned_by: Commerce
            relationship: a payment may carry one referral attribution
      - name: DeliveryGrant
        identifier: deliveryGrantId
        attributes: [projectId, paymentId, productFileVersionId, token, expiresAt, downloadCount, status, confirmedAt]
        references:
          - entity: PaymentRecord
            owned_by: Commerce
            relationship: each delivery grant belongs to one paid transaction
          - entity: ProductFileVersion
            owned_by: Commerce
            relationship: delivery serves the approved product-file version referenced at grant creation
      - name: OwnerConfirmation
        identifier: ownerConfirmationId
        attributes: [projectId, paymentId, payerIsStranger, cameThroughInstagramLoop, negativeReason, confirmedAt]
        references:
          - entity: PaymentRecord
            owned_by: Commerce
            relationship: each owner confirmation is about one payment record
      - name: FirstRupeeEvidence
        identifier: evidenceId
        attributes: [projectId, offerId, paymentId, deliveryGrantId, attributionId, ownerConfirmationId, windowStartsAt, windowEndsAt, verifiedSale, verdict, generatedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each evidence record belongs to one project
          - entity: PaymentRecord
            owned_by: Commerce
            relationship: evidence includes the verified payment record
          - entity: DeliveryGrant
            owned_by: Commerce
            relationship: evidence requires confirmed delivery
          - entity: ReferralAttribution
            owned_by: Commerce
            relationship: evidence requires valid post/referral-code attribution
          - entity: OwnerConfirmation
            owned_by: Commerce
            relationship: evidence requires the owner's stranger/loop confirmation inside the window

  - name: Learning
    summary: Metrics vault, playbook, weekly analysis, single suggestion slot and verdict (existing u7 learning)
    behaviour: >
      Projects commerce/Instagram facts idempotently into metrics tables; missing values are
      recorded as measured:false ("not yet measured", never zero); keeps the append-only
      playbook entries with evidence and first-rupee evidence records read-only; runs weekly
      analysis with honest NotEnoughData; owns the single SuggestionSlot (one suggestion per
      30-day window, showing evidence, source metrics, reasoning and expected outcome; Accept
      records the change with evidence and closes the slot, Skip closes the slot; the 30-day
      verdict reuses the same slot and never shows a second suggestion); experiments and
      plan-change proposals through ReviewDesk; bounded tick; no external calls or direct
      provider spend.
    responsibilities:
      - Idempotent metrics projection and daily rollups
      - not-yet-measured unknown-state handling (never zero)
      - Append-only playbook entries and read-only first-rupee evidence display
      - Single suggestion slot lifecycle (Accept/Skip) and 30-day verdict in same slot
      - Weekly analysis, experiments and plan-change proposal through ReviewDesk
    depends_on:
      - component: ContentStudio
        interaction: submits plan-change proposals through ReviewDesk
        style: sync
      - component: Brain
        interaction: reads decision records for weekly analysis
        style: sync
      - component: Foundation
        interaction: reads project scope and writes audit entries; checks permission-mode/request/grants before internal analysis and playbook updates
        style: sync
    dependents:
      - component: Commerce
        interaction: enqueues evidence/metrics facts for the metrics projection and playbook
      - component: Console
        interaction: renders metrics vault, suggestion slot, verdict and playbook entries
      - component: DailyCycleOrchestrator
        interaction: requests daily suggestion evaluation and 30-day verdict generation
    external_dependencies: []
    entities:
      - name: PlaybookEntry
        identifier: entryId
        attributes: [projectId, decision, evidence, sourceRefs, recordedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each playbook entry belongs to one project
      - name: SuggestionSlot
        identifier: slotId
        attributes: [projectId, windowStartsAt, windowEndsAt, suggestion, evidence, sourceMetrics, reasoning, expectedOutcome, state]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each suggestion slot belongs to one project
      - name: ExperimentVerdict
        identifier: verdictId
        attributes: [projectId, windowStartsAt, windowEndsAt, outcome, evidenceSummary, generatedAt]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each verdict belongs to one project

  - name: Console
    summary: Owner console views, screens, client islands and BFF reads/writes (existing u8 console)
    behaviour: >
      Server pages verify the owner session and return safe DTOs (no raw rows, secrets, tokens
      or buyer PII); BFF write routes enforce owner session + same-origin for owner-originated
      writes, strict body validation and project ownership; provider webhooks and scheduler
      ticks do not require an owner session or browser Origin header (they authenticate by
      verified provider signature or dedicated scheduler credential); renders the refined
      mockups screens with existing console primitives and named new components; exposes only
      the single owner account path and no sign-up; copy surfaces unavailable state honestly;
      links checked safe; pause/cap and permission gates shown with fail-closed copy.
      Owns the setup readiness gate UI (AC1.4.2–AC1.4.3): renders the ordered four-step setup
      checklist/progress with done/pending and where each connects; when setup, permissions/
      caps save and offer acceptance are not all complete, hides content proposals from the
      Queue, blocks live publish and checkout/payment controls, and shows the missing
      prerequisite; the gate is also enforced server-side by InstagramChannel and Commerce.
      Owns the single-owner sign-in surface (`/signin`, no sign-up/second-owner path) and the
      legacy buyer-facing pages: `/go` referral-code entry page (`ReferralEntryForm`) and the
      `/buy/[token]` buyer product page states (coming soon, published pay CTA, paying,
      payment succeeded/delivery ready, delivery failed, payment failed).
    responsibilities:
      - Console shell, navigation, Queue/Dashboard/Research & Offer/Studio/Playbook/Settings screens
      - Safe DTO views over Foundation/Runtime/Brain/ContentStudio/InstagramChannel/Commerce/Learning
      - BFF routes enforcing owner session + same-origin for owner-originated console writes
      - Setup readiness gate UI: ordered checklist/progress, Queue hiding, blocked live controls, missing-prerequisite display
      - Single-owner sign-in page (`/signin`) and legacy buyer pages `/go` (`ReferralEntryForm`) and `/buy/[token]` (buyer-page states)
      - New components from refined mockups (OfferDecisionCard, publish/unpublish dialogs, ProductFileVersionPanel, PermissionModeForm, SetupChecklistCard/SetupProgress, ProposalCard/EditPanel/RejectDialog, PermissionRequestCard, RequestDraftButton, PublishFailureCard, CapReachedBanner, MetricsCard, SuggestionSlot, VerdictPanel, EvidenceConfirmationPanel, DeliveryFailureAlert, PlaybookEntry, ReferralEntryForm)
    depends_on:
      - component: Foundation
        interaction: verifies owner session and reads project list
        style: sync
      - component: Runtime
        interaction: reads caps view, provider operations and jobs
        style: sync
      - component: Brain
        interaction: renders research reports, strategy, answers and decisions
        style: sync
      - component: ContentStudio
        interaction: renders proposals, queue/edit/reject and product-file studio surfaces
        style: sync
      - component: InstagramChannel
        interaction: renders publications, metrics and connection state
        style: sync
      - component: Commerce
        interaction: renders offer publish/unpublish, product file versions, payments, delivery and evidence
        style: sync
      - component: Learning
        interaction: renders metrics, suggestion slot, verdict and playbook
        style: sync
    dependents: []
    external_dependencies: []
    entities: []

  - name: Operations
    summary: Backup, restore, readiness and monitoring operations (existing u9 operations)
    behaviour: >
      Exports logical tables with checksums, compresses, encrypts with AES-256-GCM, stores
      checksummed artifacts with bounded retention, restores with verification, exposes
      readiness checks and records audit entries; no change to production data without owner
      action; operates within free-tier limits.
    responsibilities:
      - Encrypted backups and checksummed restore drills
      - Readiness checks and deduplicated alerts
      - Retention pruning within free-tier limits
    depends_on:
      - component: Foundation
        interaction: writes audit entries and reads readiness/project data
        style: sync
    dependents: []
    external_dependencies:
      - name: GitHub Actions artifacts / API
        kind: third-party-api
        purpose: Stores encrypted backup artifacts and raises deduplicated issue alerts
      - name: PostgreSQL / PGlite
        kind: database
        purpose: Exports and restores logical tables
    entities: []

  - name: DailyCycleOrchestrator
    summary: Thin once-daily 09:00 IST coordinate for checks, insights, suggestion/verdict and draft limits (new)
    behaviour: >
      Triggered by the dedicated scheduler credential exactly once daily at 09:00 IST
      (Asia/Kolkata time zone, independent of server timezone); never requires an owner
      session or browser Origin header and rejects missing/invalid scheduler credentials;
      checks integrations, permissions, cap/pause state (fail closed when unreadable, treated
      as paused, no model spend/external action) and pending work; calls InstagramChannel to
      collect available insights for loop-published posts only when
      instagram_business_manage_insights is granted (missing permission recorded, no metrics
      fabricated); asks Learning to evaluate suggestions within the single slot and generate
      the 30-day verdict when due; respects owner-requested drafting caps (max 3 new post
      proposals per rolling seven days) and U2 Ledger caps; never publishes content or
      activates an offer automatically; records a DailyRunRecord and audit entry.
    responsibilities:
      - Single daily 09:00 IST run coordination with idempotent run record
      - Pre-flight checks of integrations, permissions, caps/pause and pending work
      - Orchestrating insights, suggestion/verdict and draft allowance without auto-publish
      - Fail-closed behaviour on unreadable cap/pause state
    depends_on:
      - component: Foundation
        interaction: reads project list, permission-mode/request state and writes audit entries for daily runs
        style: sync
      - component: Runtime
        interaction: reads fail-closed cap/pause state before and during actions
        style: sync
      - component: ContentStudio
        interaction: checks drafting allowance and limits new post proposals
        style: sync
      - component: InstagramChannel
        interaction: requests available insights collection for loop-published posts
        style: sync
      - component: Learning
        interaction: requests suggestion evaluation and 30-day verdict checks
        style: sync
    dependents: []
    external_dependencies:
      - name: External scheduler (cron)
        kind: other
        purpose: Invokes the daily tick route at 09:00 IST with the dedicated scheduler credential
    entities:
      - name: DailyRunRecord
        identifier: runId
        attributes: [projectId, scheduledForIst, startedAt, completedAt, checksSummary, outcome]
        references:
          - entity: Project
            owned_by: Foundation
            relationship: each daily run record belongs to one project
```

## Part B — Human-readable view

### Component Diagram

```mermaid
flowchart TD
    Foundation["Foundation (u1)"]
    Runtime["Runtime (u2)"]
    Brain["Brain (u3)"]
    ContentStudio["ContentStudio (u4)"]
    InstagramChannel["InstagramChannel (u5)"]
    Commerce["Commerce (u6)"]
    Learning["Learning (u7)"]
    Console["Console (u8)"]
    Operations["Operations (u9)"]
    DailyCycleOrchestrator["DailyCycleOrchestrator (new)"]

    Runtime -->|project scope, audit, secrets| Foundation
    Brain -->|provider hub| Runtime
    Brain -->|audit, scope| Foundation
    ContentStudio -->|render/media/eval via runtime| Runtime
    ContentStudio -->|audit, scope| Foundation
    InstagramChannel -->|approved content, ApprovalGate| ContentStudio
    InstagramChannel -->|jobs, media, ledger| Runtime
    InstagramChannel -->|connection, secrets, audit, permission mode| Foundation
    InstagramChannel -->|offer accepted gate (may stay Unpublished)| Commerce
    Commerce -->|ApprovalGate, preview state| ContentStudio
    Commerce -->|ledger, media, outbox| Runtime
    Commerce -->|owner session, audit, scope| Foundation
    Commerce -->|metrics/evidence facts| Learning
    Learning -->|ReviewDesk plan changes| ContentStudio
    Learning -->|decision records| Brain
    Learning -->|audit, scope| Foundation
    Console -->|session, projects| Foundation
    Console -->|caps, providers, jobs| Runtime
    Console -->|research, decisions| Brain
    Console -->|proposals, queue, studio| ContentStudio
    Console -->|publications, metrics, connection| InstagramChannel
    Console -->|offers, payments, delivery, evidence| Commerce
    Console -->|metrics, suggestion, verdict, playbook| Learning
    Operations -->|audit, readiness| Foundation
    DailyCycleOrchestrator -->|projects, audit| Foundation
    DailyCycleOrchestrator -->|cap/pause state| Runtime
    DailyCycleOrchestrator -->|drafting allowance| ContentStudio
    DailyCycleOrchestrator -->|insights collection| InstagramChannel
    DailyCycleOrchestrator -->|suggestion, verdict| Learning
```

**Text fallback:** Foundation sits at the root with no internal dependencies (and owns permission-mode settings, requests, grants and enforcement checks); Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning, Console, Operations and DailyCycleOrchestrator depend downward on Foundation; Brain/ContentStudio/InstagramChannel/Commerce/Console/DailyCycleOrchestrator use Runtime for money gate, provider calls, jobs and media; InstagramChannel and Commerce consume ContentStudio's ApprovalGate/ReviewDesk; InstagramChannel reads Commerce's offer accepted state (the offer may remain Unpublished) for the pre-publish setup gate; Commerce sends metrics/evidence facts to Learning, which reads Brain decision records and submits plan changes through ContentStudio; Console reads all owner-facing units; Operations depends only on Foundation; DailyCycleOrchestrator coordinates Runtime, ContentStudio, InstagramChannel and Learning for the 09:00 IST run without publishing or activating offers.

### Component Summary

| Component | Purpose | Depends On | Dependents | Entities Owned |
|---|---|---|---|---|
| Foundation | Tenancy, owner session, audit, secrets, connection binding, permission modes, edge auth boundary | — | Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning, Console, Operations, DailyCycleOrchestrator | Project, OwnerSession, AuditEntry, SecretRecord, InstagramConnection, PermissionModeSetting, PermissionRequest, PermissionGrant |
| Runtime | Ledger money gate, ProviderHub, jobs, private media | Foundation | Brain, ContentStudio, InstagramChannel, Commerce, Console, DailyCycleOrchestrator | SpendReservation, PauseState, MediaObject, JobRecord |
| Brain | Cited research, strategy/offer reasoning, decisions | Runtime, Foundation | Console, Learning | ResearchReport, StrategyBrief, DecisionRecord |
| ContentStudio | Proposals, referral codes, render, self-evaluation, ReviewDesk/ApprovalGate | Runtime, Foundation | InstagramChannel, Commerce, Learning, Console, DailyCycleOrchestrator | ContentProposal, ReferralCode, ApprovalAuthorization |
| InstagramChannel | Publish approved content, insights collection, webhooks, pre-publish setup gate | ContentStudio, Runtime, Foundation, Commerce | Console, DailyCycleOrchestrator | Publication, InsightSnapshot |
| Commerce | Offer publication, product files, referral validation, checkout/payment/delivery, privacy/retention, evidence/verdict, checkout setup gate | ContentStudio, Foundation, Runtime, Learning | Console, InstagramChannel | Offer, ProductFileVersion, ReferralAttribution, ClickOut, PaymentRecord, DeliveryGrant, OwnerConfirmation, FirstRupeeEvidence |
| Learning | Metrics vault, playbook, single suggestion slot, verdict | ContentStudio, Brain, Foundation | Commerce, Console, DailyCycleOrchestrator | PlaybookEntry, SuggestionSlot, ExperimentVerdict |
| Console | Owner console views, screens, BFF writes/reads | Foundation, Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning | — | — |
| Operations | Encrypted backup, restore, readiness, monitoring | Foundation | — | — |
| DailyCycleOrchestrator | Once-daily 09:00 IST coordination and fail-closed pre-checks | Foundation, Runtime, ContentStudio, InstagramChannel, Learning | — | DailyRunRecord |

### Entity Ownership

| Entity | Owning Component | Identifier | Attributes | References |
|---|---|---|---|---|
| Project | Foundation | projectId | name, lifecycleState, createdAt, updatedAt | — |
| OwnerSession | Foundation | sessionId | ownerId, projectId, issuedAt, expiresAt | Project (Foundation) |
| AuditEntry | Foundation | auditEntryId | actor, action, resource, timestamp, outcome | Project (Foundation) |
| SecretRecord | Foundation | secretId | provider, sealedValue, keyVersion, updatedAt | — |
| InstagramConnection | Foundation | connectionId | providerAccountId, status, tokenSecretRef, needsReauthorisation, connectedAt | Project (Foundation), SecretRecord (Foundation) |
| PermissionModeSetting | Foundation | permissionSettingId | projectId, mode, scope, decidedBy, decidedAt, expiresAt | Project (Foundation) |
| PermissionRequest | Foundation | permissionRequestId | projectId, action, scope, status, requestedAt, expiresAt, decidedAt, outcome | Project (Foundation) |
| PermissionGrant | Foundation | permissionGrantId | projectId, action, scope, mode, consumedAt, expiresAt, revokedAt | Project (Foundation), PermissionRequest (Foundation) |
| SpendReservation | Runtime | reservationId | projectId, providerOperation, amountPaise, capWindow, state, reservedAt | Project (Foundation) |
| PauseState | Runtime | pauseId | projectId, paused, reason, updatedAt | Project (Foundation) |
| MediaObject | Runtime | mediaObjectId | projectId, storageKey, contentType, byteSize, createdAt | Project (Foundation) |
| JobRecord | Runtime | jobId | projectId, kind, state, attempts, runAfter, completedAt | Project (Foundation) |
| ResearchReport | Brain | reportId | projectId, niche, sources, claims, createdAt | Project (Foundation) |
| StrategyBrief | Brain | strategyId | projectId, offerDirection, reasoning, sourceRefs, createdAt | ResearchReport (Brain), Project (Foundation) |
| DecisionRecord | Brain | decisionId | projectId, source, evidence, proposedChange, createdAt | Project (Foundation) |
| ContentProposal | ContentStudio | proposalId | projectId, format, caption, mediaRefs, priceNote, status, version, contentHash, evaluationResult, createdAt | Project (Foundation), MediaObject (Runtime) |
| ReferralCode | ContentStudio | code | proposalId, code, embeddedInCaption, embeddedInCreative, createdAt | ContentProposal (ContentStudio) |
| ApprovalAuthorization | ContentStudio | authorizationId | proposalId, version, contentHash, consumedAt, expiresAt | ContentProposal (ContentStudio) |
| Publication | InstagramChannel | publicationId | projectId, proposalId, referralCode, approvedVersion, contentHash, platformPostId, publishStatus, idempotencyKey, failureReason, publishedAt | Project (Foundation), ContentProposal (ContentStudio), ReferralCode (ContentStudio) |
| InsightSnapshot | InstagramChannel | snapshotId | projectId, publicationId, metric, value, availability, measuredAt | Publication (InstagramChannel) |
| Offer | Commerce | offerId | projectId, title, pricePaise, buyer, state, approvedFileVersionId, acceptedAt, publishedAt | Project (Foundation), ProductFileVersion (Commerce) |
| ProductFileVersion | Commerce | productFileVersionId | projectId, offerId, versionNumber, mediaObjectRef, approvedAt, status | Project (Foundation), Offer (Commerce), MediaObject (Runtime) |
| ReferralAttribution | Commerce | attributionId | projectId, referralCode, publicationId, paymentId, status, capturedAt | ReferralCode (ContentStudio), Publication (InstagramChannel), PaymentRecord (Commerce) |
| ClickOut | Commerce | clickOutId | projectId, publicationId, target, clickedAt | Project (Foundation), Publication (InstagramChannel) |
| PaymentRecord | Commerce | paymentId | projectId, offerId, amountPaise, currency, providerRef, status, paidAt, referralAttributionId | Project (Foundation), Offer (Commerce), ReferralAttribution (Commerce) |
| DeliveryGrant | Commerce | deliveryGrantId | projectId, paymentId, productFileVersionId, token, expiresAt, downloadCount, status, confirmedAt | PaymentRecord (Commerce), ProductFileVersion (Commerce) |
| OwnerConfirmation | Commerce | ownerConfirmationId | projectId, paymentId, payerIsStranger, cameThroughInstagramLoop, negativeReason, confirmedAt | PaymentRecord (Commerce) |
| FirstRupeeEvidence | Commerce | evidenceId | projectId, offerId, paymentId, deliveryGrantId, attributionId, ownerConfirmationId, windowStartsAt, windowEndsAt, verifiedSale, verdict, generatedAt | Project (Foundation), PaymentRecord (Commerce), DeliveryGrant (Commerce), ReferralAttribution (Commerce), OwnerConfirmation (Commerce) |
| PlaybookEntry | Learning | entryId | projectId, decision, evidence, sourceRefs, recordedAt | Project (Foundation) |
| SuggestionSlot | Learning | slotId | projectId, windowStartsAt, windowEndsAt, suggestion, evidence, sourceMetrics, reasoning, expectedOutcome, state | Project (Foundation) |
| ExperimentVerdict | Learning | verdictId | projectId, windowStartsAt, windowEndsAt, outcome, evidenceSummary, generatedAt | Project (Foundation) |
| DailyRunRecord | DailyCycleOrchestrator | runId | projectId, scheduledForIst, startedAt, completedAt, checksSummary, outcome | Project (Foundation) |

### External Dependencies

| Component | Dependency | Kind | Purpose |
|---|---|---|---|
| Foundation | PostgreSQL / PGlite | database | Stores project, session, audit, secret and connection records |
| Runtime | Model provider APIs (OpenAI / OpenRouter / generic) | third-party-api | Reasoning/search completions through ProviderHub only |
| Runtime | Private object storage (Supabase Storage / R2 / local) | object-store | Rendered content, product files and backups under project prefixes |
| InstagramChannel | Instagram / Meta Graph API | third-party-api | OAuth, publishing, publishing-limit and insights calls |
| Commerce | Razorpay API | third-party-api | Payment links/checkout and signed payment/refund webhooks |
| Operations | GitHub Actions artifacts / API | third-party-api | Encrypted backup artifacts and deduplicated alerts |
| Operations | PostgreSQL / PGlite | database | Logical table export/restore |
| DailyCycleOrchestrator | External scheduler (cron) | other | Invokes the 09:00 IST tick with the dedicated scheduler credential |

### Rationale

| Component | Why it is a distinct building block |
|---|---|
| Foundation | Distinct lifecycle: identity, tenancy, audit, secret custody and the permission-mode gate underpin every other component; owning them once prevents duplicated security boundaries. |
| Runtime | Distinct concern: the only place money is reserved/spent and the only provider/object-storage gateway; fail-closed caps and pause state must be shared by every caller. |
| Brain | Distinct data ownership and change rate: research, strategy and immutable decision records change when model/research prompts evolve, independently of content and commerce. |
| ContentStudio | Distinct lifecycle: proposal drafting → evaluation → approval authorization is a tightly coupled state machine owned by ReviewDesk/ApprovalGate, consumed by InstagramChannel and Commerce. |
| InstagramChannel | Distinct external boundary: only component allowed to call the Instagram Graph API, with its own publish/insights/idempotency lifecycle. |
| Commerce | Distinct concern and money boundary: offer publication, product-file versions, checkout, signed webhooks, delivery grants, attribution and first-rupee evidence all revolve around paid transactions and must stay together for atomic money correctness. |
| Learning | Distinct data ownership: metrics projection, playbook, single suggestion slot and verdict are analytical/read-mostly concerns with bounded ticks. |
| Console | Distinct presentation boundary: renders safe DTOs and owner-authorized BFF routes; no domain state owned, so UI changes do not destabilise domain units. |
| Operations | Distinct lifecycle: backup/restore/readiness/monitoring runs on a separate operational schedule and touches data only through controlled export/import. |
| DailyCycleOrchestrator | Thin coordination over existing units: one idempotent once-daily run at 09:00 IST enforces timing/idempotency and pre-flight fail-closed checks without duplicating ownership of insights, drafting, suggestions or verdicts. |

### Ownership resolution — Offer and ProductFileVersion (authoritative, consistent with Units Generation and Contract Design)

- **Domain component:** `Commerce` is the bounded context for commerce capabilities.
- **Unit implementation ownership:** **U3 `u3-research-offer-studio`** owns Offer acceptance/publication state (`Offer` Published/Unpublished, Publish Offer & Activate Checkout / Unpublish Offer & Disable Checkout commands) and `ProductFileVersion` metadata/approval; **U6 `u6-commerce-referral-delivery-evidence`** owns referral validation, checkout/payment, delivery, privacy/retention and `FirstRupeeEvidence` and consumes U3's contracts. Contract provider for Offer/ProductFileVersion is U3; U6 is consumer.
- **Authoritative record:** this resolution is recorded in ADR-002 and ADR-003 (updated), in Units Generation (`U3`/`U6` responsibilities) and in Contract Design (`C03`/`C05`/`C08` notes). It replaces any earlier wording that assigned Offer/ProductFileVersion implementation to U6 alone, so there is one owner.

### Component-boundary alternatives considered (recorded in decisions.md)

- **Option A (chosen) — extend existing u1–u9 units + thin `DailyCycleOrchestrator`:** pros — reuses tested capabilities, preserves existing invariants (ReviewDesk/ApprovalGate, Ledger, audit), minimal new surface; cons — dual legacy stack remains; reversibility high (new component is small and removable).
- **Option B — separate parallel vertical module for the whole loop:** pros — clean start for loop code; cons — duplicates approval, ledger, media, console and audit boundaries and splits money correctness across two systems; reversibility low once data lands.
- **Option C — rewrite both stacks into one unified stack:** pros — removes legacy/new duplication; cons — high risk and cost before first revenue, violates the thin end-to-end slice posture; reversibility very low.
- Recommendation: **Option A**, chosen by the owner (Q1 A) and recorded as ADR-001.

### Deliberate dependency notes

- No dependency cycles exist: Commerce → Learning carries metrics/evidence facts while Learning reads ContentStudio/Brain only; Learning never calls Commerce. InstagramChannel → Commerce is acyclic (Commerce's closure does not include InstagramChannel) and carries only the offer-accepted gate read for live publish (offer may remain Unpublished; Published + individual approval + approved file apply to checkout/payment activation).
- Cross-component references to entities owned by another component are read-only projections or identifiers carried into records (for example `ReferralCode` on `Publication`, `MediaObject` on `ContentProposal`); writes stay with the owning component.
- Provider webhooks and scheduled ticks are authenticated by verified provider signature or dedicated scheduler credential respectively (not owner session/browser Origin), matching US1.5 and FR5.3.
