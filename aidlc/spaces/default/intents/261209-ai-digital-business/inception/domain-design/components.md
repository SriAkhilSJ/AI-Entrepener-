# Component Catalogue — AI Entrepreneur

Logical architecture. This is the code you write, not the deployment topology (that is Units Generation). Every component owns its entities; nothing is owned twice.

## Sources

- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md`
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [codekb] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/`
- [practices] `inception/practices-discovery/team-practices.md`

## Part A — machine-readable catalogue

```yaml
components:
  - name: Console
    summary: The six screens plus Settings; composes reads and sends commands.
    behaviour: >
      Renders Portfolio, Approvals, Project, Content studio, Business Brain, Create a project
      and Settings. Holds no business rule; every action is a command to a component. The Project
      screen includes a Sales panel reading Shop. Shows empty, loading, error and populated
      states, and the approval version being decided.
    depends_on: [AccessGate, ProjectRegistry, Brain, ReviewDesk, ContentStudio, Ledger, LearningLoop, Publisher, ProviderHub, Vault, PrivacyDesk, Shop]
    entities: []

  - name: AccessGate
    summary: One owner account, sessions, sign-in rate limit.
    behaviour: >
      argon2id password, session expiry after 30 days of inactivity, at most 5 failed sign-ins
      per minute per address. Never offers signup.
    entities:
      - {name: OwnerAccount, id: ownerId}
      - {name: Session, id: sessionId}
      - {name: RateLimit, id: bucket}

  - name: ProjectRegistry
    summary: Projects, lifecycle, niche and model; the tenancy boundary.
    behaviour: >
      Creates projects (Mode A/B), stores niche and business model, enforces project_id on every
      record it owns, and moves lifecycle through Not Started, Initializing, Active, Working,
      Waiting for Approval, Waiting for Trigger, Paused, Error. A niche change needs owner approval;
      an approved niche change is applied here, while the proposal is a LearningLoop PlanChange.
    entities:
      - {name: Project, id: projectId}
      - {name: ProjectSettings, id: projectId}
      - {name: LifecycleState, id: projectId}

  - name: Brain
    summary: The always-aware business intelligence per project.
    depends_on: [ProjectRegistry, MetricsVault, Chronicle]
    behaviour: >
      Assembles identity, objectives, memory, strategy, campaigns, tasks and recent performance,
      then answers with evidence and confidence. Separates facts (sourced/measured), estimates
      (assumptions/range), hypotheses (labelled) and creative suggestions. Records every important
      decision with objective, hypothesis, evidence, expected, actual, evaluation, next. Prepares
      one plan change through LearningLoop. DecisionRecord is the per-decision record; LearningLoop
      owns Experiment and PlaybookEntry and references it, so nothing is owned twice.
    entities:
      - {name: ContextSnapshot, id: snapshotId}
      - {name: DecisionRecord, id: decisionId}
      - {name: Hypothesis, id: hypothesisId}
      - {name: MemoryNote, id: noteId}

  - name: AgentRuntime
    summary: Event-driven agent selection and the 12-stage workflow.
    depends_on: [ProjectRegistry, ProviderHub, Chronicle]
    behaviour: >
      Maps an event to the agent(s) that handle it (ten roles). Runs the 12 stages
      Discover→Research→Evaluate→Decide→Plan→Create→Distribute→Acquire→Convert→Measure→Learn→Optimize,
      resumes without restarting, leases one run per project, and refuses a call before it
      exceeds a reservation. Long jobs are asynchronous with progress, timeout, failure and retry.
    entities:
      - {name: AgentRun, id: runId}
      - {name: WorkflowStage, id: stageId}
      - {name: Job, id: jobId}
      - {name: RunLease, id: leaseId}

  - name: ResearchDesk
    summary: Market, competitor, demand and affiliate research with sources.
    behaviour: >
      Searches through ProviderHub (SearXNG primary, DuckDuckGo Instant Answers supplementary),
      fetches pages, and returns claims tied to a fetched source. Discovers affiliate programs
      with commission, payout terms and cookie window; never fabricates one. Produces the
      business strategy with at least two alternatives.
    entities:
      - {name: ResearchReport, id: reportId}
      - {name: Opportunity, id: opportunityId}
      - {name: AffiliateCandidate, id: candidateId}
      - {name: Source, id: sourceId}
      - {name: Strategy, id: strategyId}

  - name: ContentStudio
    summary: Strategy, creative briefs, production and evaluation.
    depends_on: [ResearchDesk, ProviderHub, MediaStore, ReviewDesk, Chronicle]
    behaviour: >
      Turns the strategy into pillars, calendar and campaigns; writes hooks and briefs; produces
      captions, images, carousels and reels through ProviderHub. Local rendering is the guaranteed
      path; Canva is preferred when entitled; Gemini Omni is optional and budget-approved.
      Evaluates hook, relevance, brand, quality and CTA before the owner sees it.
    entities:
      - {name: ContentPlan, id: planId}
      - {name: Draft, id: draftId}
      - {name: CreativeBrief, id: briefId}
      - {name: RenderJob, id: renderId}
      - {name: ContentEvaluation, id: evaluationId}

  - name: ReviewDesk
    summary: The one cross-project approval surface; versioned decisions.
    behaviour: >
      Holds every post, reply, listing, affiliate link, DM response and plan/niche change as an
      item with waiting, approved, edited or rejected states. An approval binds to the current
      content hash; any edit invalidates it and returns the item to waiting. Rejection needs one
      line of reason. Open-only outside this component.
    entities:
      - {name: ReviewItem, id: itemId}
      - {name: ReviewDecision, id: decisionId}
      - {name: ApprovalVersion, id: versionHash}

  - name: Publisher
    summary: The only component that talks to Instagram, per project.
    depends_on: [ReviewDesk, Vault, MediaStore, MetricsVault, Chronicle]
    behaviour: >
      Holds one professional account per project, verifies the token, publishes approved posts,
      reels, carousels and replies, reads account-level and media-level insights, comments and
      permitted DMs. Never publishes without an approved version. Failures are visible and
      idempotent; a reconnect restores publishing.
    entities:
      - {name: AccountLink, id: accountLinkId}
      - {name: Publication, id: publicationId}
      - {name: InsightSnapshot, id: insightId}
      - {name: Comment, id: commentId}
      - {name: Conversation, id: conversationId}

  - name: Shop
    summary: Affiliate, own product, content deals, checkout, delivery, refunds.
    depends_on: [ReviewDesk, Ledger, MediaStore, Vault, MetricsVault, Chronicle]
    behaviour: >
      Mints the affiliate link at draft time; lists what is sold, the price, what the buyer
      receives and the checkout link; creates checkout and records only provider-confirmed
      payment; keeps a masked buyer reference (project-scoped, deleted by PrivacyDesk while the
      sale record survives); delivers a private expiring file link from MediaStore; records
      provider refunds; imports confirmed commissions; records content-deal deliverables and
      owner-confirmed payment.
    entities:
      - {name: Listing, id: listingId}
      - {name: LinkToken, id: token}
      - {name: Sale, id: saleId}
      - {name: Buyer, id: buyerId}
      - {name: Delivery, id: deliveryId}
      - {name: Refund, id: refundId}
      - {name: ContentDeal, id: dealId}
      - {name: ClickOut, id: clickId}

  - name: Ledger
    summary: Money facts, caps and reservations.
    behaviour: >
      Records revenue, confirmed commission, expense, profit, ROI and attribution per project and
      portfolio. Reserves estimated cost atomically before a call; concurrent calls and retries
      share the reservation. Enforces ₹500 lifetime across the portfolio and ₹10/day per project,
      with 00:00 IST reset. At a cap, pauses; the owner may wait, authorize one over-cap operation
      (audited), or raise the cap. Estimated and confirmed money stay separate.
    entities:
      - {name: MoneyFact, id: factId}
      - {name: Expense, id: expenseId}
      - {name: CapState, id: projectId}
      - {name: Reservation, id: reservationId}
      - {name: RoiSnapshot, id: snapshotId}

**Sole money gate.** Ledger is the only component that reserves. ProviderHub calls `reserve` before every provider call; AgentRuntime cannot spend except through ProviderHub; no other component reserves.

  - name: LearningLoop
    summary: Playbook, weekly analysis, experiments and pivot.
    depends_on: [MetricsVault, ReviewDesk, ProjectRegistry, Chronicle]
    behaviour: >
      Keeps patterns with evidence and confidence; retires but never deletes. Analyses the week,
      names the weakest gate and the pattern behind it, and proposes one change. On failure:
      change one thing (offer, format or angle), record why, keep going; a niche change needs
      approval; ask after three failures. LearningLoop owns PlanChange, including a niche-change
      proposal; Brain proposes through it, ReviewDesk approves, ProjectRegistry applies.
    entities:
      - {name: PlaybookEntry, id: entryId}
      - {name: WeeklyAnalysis, id: analysisId}
      - {name: Experiment, id: experimentId}
      - {name: PlanChange, id: planChangeId}

  - name: ProviderHub
    summary: Model, video, image, search and renderer providers behind interfaces.
    depends_on: [Ledger, Chronicle]
    behaviour: >
      Selects the best available provider for a task, shows estimated cost, expected benefit and
      a quality evaluation before an expensive call, and switches by configuration. ProviderConfig
      lists each capability, its ordered providers and the last quality score; selection follows
      that order. Never suggests an inferior provider to save money; a cheaper one is used only
      if its quality score is equal or higher. This is the only path for model, video, image,
      search and renderer calls; Publisher and Shop call their own official APIs. ProviderConfig
      holds the task→capability map and the ordered providers. The quality score comes from a
      benchmark of sampled tasks (QualityEvaluation); cold start uses the configured order, and a
      tie keeps it. For autonomous runs, cost and benefit are recorded and shown after the call;
      the owner is prompted only for operator-initiated expensive operations, never mid-run.
      Records the provider with every call.
    entities:
      - {name: ProviderConfig, id: providerId}
      - {name: QualityEvaluation, id: evaluationId}
      - {name: CostEstimate, id: estimateId}

  - name: Chronicle
    summary: Append-only audit of what happened and why.
    behaviour: >
      Records every run, decision, approval, publication, refusal, provider call and money event
      with actor, time and reason. Never rewrites; a correction is a new entry naming the old one.
    entities:
      - {name: ActivityEntry, id: entryId}

  - name: Vault
    summary: Encrypted credentials.
    behaviour: >
      Encrypts the Instagram token and payment keys at rest; never logs a secret; decrypts in
      memory for one call only.
    entities:
      - {name: Secret, id: secretId}

  - name: PrivacyDesk
    summary: Customer data retention, export and deletion.
    behaviour: >
      Applies minimisation and retention; exports in a named format; deletes or anonymizes PII
      while retaining the sale, refund and profit records the business needs; audits every
      request. Served by the Console's Settings → Data control.
    depends_on: [MetricsVault, Shop, Chronicle]
    entities:
      - {name: DataRequest, id: requestId}
      - {name: RetentionPolicy, id: policyId}

  - name: MediaStore
    summary: Project-scoped images, reels, carousel assets and product files.
    behaviour: >
      Owns every stored file. Keys are project-scoped (`projects/<projectId>/<kind>/<id>`), and
      each object records bytes, kind, owner ref, expiry and retention. ContentStudio, Publisher
      and Shop read and write through it. A delivery file link expires after 7 days and allows at
      most 5 downloads. A file never leaves its project.
    depends_on: [Vault, Chronicle]
    entities:
      - {name: MediaObject, id: mediaId}

  - name: MetricsVault
    summary: Read-only projection of insights, clicks, sales and content performance.
    behaviour: >
      Fed by Publisher (account and media insights), Shop (clicks, sales) and Ledger (money).
      Brain and LearningLoop read it instead of crossing the publish or money paths. It owns no
      source of truth; a figure exists only when its source recorded it.
    depends_on: [Chronicle]
    entities: []
```

## Part B — human-readable view

```mermaid
flowchart TD
  UI[Console] --> AG[AccessGate]
  UI --> PR[ProjectRegistry]
  UI --> BR[Brain]
  UI --> RD[ReviewDesk]
  UI --> CS[ContentStudio]
  UI --> LED[Ledger]
  UI --> LL[LearningLoop]
  UI --> PB[Publisher]
  PR --> AR[AgentRuntime]
  BR --> AR
  AR --> RS[ResearchDesk]
  AR --> CS
  AR --> LL
  AR --> PH[ProviderHub]
  RS --> PH
  CS --> PH
  CS --> RD
  CS --> MS[MediaStore]
  PB --> RD
  PB --> MS
  PB --> VA[Vault]
  PB --> MV[MetricsVault]
  UI --> SH
  UI --> PD[PrivacyDesk]
  SH --> RD
  SH --> LED
  SH --> MS
  SH --> VA
  SH --> MV
  SH --> PD
  PB --> LED
  PH --> LED
  LED --> MV
  BR --> MV
  LL --> MV
  MV --> PD
  PD --> CH
  LED --> CH[Chronicle]
  BR --> CH
  AR --> CH
  RD --> CH
  CS --> CH
  SH --> CH
  PH --> CH
  MS --> CH
  VA --> CH
  AG --> CH
```

| Component | One line | Owns |
|---|---|---|
| Console | Six screens + Settings | — |
| AccessGate | One owner, sessions | OwnerAccount, Session, RateLimit |
| ProjectRegistry | Projects, lifecycle, tenancy | Project, ProjectSettings, LifecycleState, NicheChange |
| Brain | Evidence-backed business intelligence | ContextSnapshot, DecisionRecord, Hypothesis, MemoryNote |
| AgentRuntime | Agents, 12 stages, jobs | AgentRun, WorkflowStage, Job, RunLease |
| ResearchDesk | Market and affiliate research | ResearchReport, Opportunity, AffiliateCandidate, Source |
| ContentStudio | Content strategy and production | ContentPlan, Draft, CreativeBrief, RenderJob, ContentEvaluation |
| ReviewDesk | One approval surface, versioned | ReviewItem, ReviewDecision, ApprovalVersion |
| Publisher | Instagram per project | AccountLink, Publication, InsightSnapshot, Comment, Conversation |
| Shop | Affiliate, product, deals, delivery | Listing, LinkToken, Sale, Delivery, Refund, ContentDeal, ClickOut |
| Ledger | Money, caps, reservations | MoneyFact, Expense, CapState, Reservation, RoiSnapshot |
| LearningLoop | Playbook, analysis, pivot | PlaybookEntry, WeeklyAnalysis, Experiment, PlanChange |
| ProviderHub | Quality-first providers | ProviderConfig, QualityEvaluation, CostEstimate |
| MediaStore | Project-scoped stored files | MediaObject |
| MetricsVault | Read projection of insights, clicks, sales | — (projection only) |
| Chronicle | Append-only audit | ActivityEntry |
| Vault | Encrypted credentials | Secret |
| PrivacyDesk | Customer data retention, export, deletion | DataRequest, RetentionPolicy |

## Tenancy and isolation

`project_id` is on every project-owned record: Project registry, Brain memory, runs, research, content, review items, publications, sales, money facts, playbook entries, provider configs, secrets and stored media. AccessGate authenticates the owner; the repository scopes every read and write by the active project. **Files are MediaStore keys** (`projects/<projectId>/<kind>/<id>`), so storage is scoped exactly like rows. Isolation is proven by AT32 across queries, jobs and storage.

### Tenancy contract

- **Active project:** the Console's selected project; every command and job carries `projectId`; a webhook resolves its project from the provider reference before writing.
- **Project-scoped:** every record above, plus `Job`, `Conversation`, `Comment`, `InsightSnapshot`, `Listing`, `Delivery`, `Refund`, `ClickOut`, `Reservation`, `ProviderConfig`, `Secret`, `MediaObject`, `DataRequest`.
- **Portfolio-scoped:** `CapState` holds the portfolio lifetime total and the per-project daily totals (one portfolio row plus one row per project).
- **Keys:** `ProviderConfig` is `(projectId, capability)`; `Secret` is `(projectId, kind)`; MediaStore objects are `projects/<projectId>/<kind>/<id>`.

## Interaction diagrams

### Draft → approve → publish

```mermaid
sequenceDiagram
  participant AR as AgentRuntime
  participant CS as ContentStudio
  participant RD as ReviewDesk
  participant O as Owner
  participant PB as Publisher
  participant IG as Instagram
  AR->>CS: produce drafts
  CS->>RD: enqueue with caption, disclosure, link
  RD-->>O: one cross-project queue
  O->>RD: approve version
  PB->>RD: read approved version
  PB->>IG: publish
  IG-->>PB: post id
  PB->>RD: mark published
```

### Money

```mermaid
sequenceDiagram
  participant SH as Shop
  participant P as Provider
  participant LG as Ledger
  participant V as Vault
  SH->>P: create checkout
  P-->>SH: signed payment webhook
  SH->>LG: record confirmed sale
  SH->>V: issue encrypted download token
  P-->>SH: refund webhook
  SH->>LG: reverse the named sale
```

### Quality-first operation

```mermaid
sequenceDiagram
  participant AR as AgentRuntime
  participant PH as ProviderHub
  participant LG as Ledger
  participant O as Owner
  AR->>PH: choose provider for task
  PH->>LG: reserve estimated cost
  PH-->>O: provider, cost, benefit, quality score
  O->>PH: proceed / change plan / switch
  PH->>AR: run with the chosen provider
```

## Failure isolation

- Publisher is the only Instagram caller; its failure never blocks the Console, ReviewDesk or Chronicle.
- ProviderHub is the only external-call path; a provider outage affects one task, not the record.
- Ledger reserves before calls; a provider outage cannot overspend.
- Vault holds secrets; a decrypt failure blocks one integration, not the business.

## Deliberate omissions

Deployment topology, technology choices, physical schema and test strategy belong to later stages.
