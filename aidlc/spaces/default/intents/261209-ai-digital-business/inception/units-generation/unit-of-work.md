# Unit of Work — AI Entrepreneur

Nine implementable units. Each is independently testable and deployable into the single modular monolith. Components are grouped by change cadence and failure boundary, not by layer.

Requirements these units implement: `inception/requirements-analysis/requirements.md` — all 12 functional groups (FR1–FR12), NFR1–NFR11 and AT1–AT38 are traced to a unit in `traceability.json`; the architecture they follow is `inception/domain-design/components.md` with its 12 ADRs in `decisions.md`.

## Units

| Unit ID | Directory | Unit | Kind | Components | Stories | Complexity |
|---|---|---|---|---|---|---|
| U1 | u1-foundation | Foundation | service | AccessGate, ProjectRegistry, Vault, Chronicle | US1, US8, US14, US16, US17, US18 | L |
| U2 | u2-runtime | Runtime | service | AgentRuntime, ProviderHub, Ledger, MediaStore | US2, US5, US6, US7, US10, US11, US15 | XL |
| U3 | u3-brain | Brain | service | Brain, ResearchDesk | US1, US4, US6 | L |
| U4 | u4-content | Content | service | ContentStudio, ReviewDesk | US3, US7, US8 | L |
| U5 | u5-instagram | Instagram | service | Publisher | US8, US9 | M |
| U6 | u6-commerce | Commerce | service | Shop, PrivacyDesk | US9, US10, US14 | L |
| U7 | u7-learning | Learning | service | MetricsVault, LearningLoop | US12, US13 | L |
| U8 | u8-console | Console | ui | Console | US1, US2, US3, US4, US10, US11, US13, US15, US19 | L |
| U9 | u9-operations | Operations | packaging | backup, CI, deploy, observability | US16, US19 | S |

The Stories column is generated from `unit-of-work-story-map.md`; where a unit appears on a story row, it appears here.

## Superseded directories

`construction/u2-voice`, `construction/u3-mind`, `construction/u4-shop` and `construction/u5-face` belong to an earlier five-unit decomposition and are retired. They are kept only as a record; nothing in this plan builds on them, and a prior unit name never maps onto a new one by position. `construction/u1-foundation` keeps its name and is the only directory that carries over. Contract Design and Code Generation write to the directories in the table above and nowhere else.

## Responsibilities

**U1 Foundation** — the owner session, the project record and its lifecycle, project-scoped secrets, the append-only audit. Owns: `Project`, `ProjectSettings`, `LifecycleState`, `Session`, `Secret`, `InstagramConnection`, `ActivityEntry`. Delivers: sign-in, create project (niche, business model, name), pause/resume/archive, encrypted credential storage, the Instagram connection record (the token itself stays in the secret store), audit read, backup/restore.

**U2 Runtime** — the job runner and every external model call. Owns: `Job`, `Conversation`, `ProviderConfig`, `QualityEvaluation`, `CostEstimate`, `CapState`, `Reservation`, `MediaObject`. Also declares the `MetricsPort` interface (see integration points). Delivers: the 12-stage event-driven run, async jobs with progress/timeout/retry, quality-first provider selection, the ₹500 portfolio and ₹10/day project caps with atomic reservations, project-scoped media storage.

**U3 Brain** — research and strategy. Owns: `ResearchReport`, `Opportunity`, `AffiliateCandidate`, `Source`, `Strategy`, `DecisionRecord`. Delivers: sourced research, strategy per project, Business Brain answers with evidence and sources, and the per-decision record (objective, hypothesis, evidence, expected, actual, evaluation, next) which carries the one proposed change as a field. U3 writes no plan change and no approval item; U7 reads the record and turns it into a `PlanChange`.

**U4 Content** — production and approval. Owns: `ContentItem`, `ReviewItem`, `Approval`. Delivers: brief, copy, image/carousel/reel, local rendering guarantee, the versioned approval item bound to the content hash, and the owner surface for approving a plan or niche change proposed elsewhere.

**U5 Instagram** — the only Instagram caller, and the owner of the insight record. Owns: `Publication`, `Comment`, `InsightSnapshot` (read and written through U1's `InstagramConnection` repository). Delivers: per-project connect and reconnect, publish after approval, insights pull, comment intake, DM reply drafts. **`InsightSnapshot` is written here and nowhere else**; U7 receives its figures through U5's `recordFact` call on `MetricsPort` and never reads the table directly.

**U6 Commerce** — money and customer data. Owns: `Offer`, `Listing`, `AffiliateLink`, `ClickOut`, `Sale`, `Buyer`, `Delivery`, `Refund`, `ContentDeal`, `DataRequest`, `RetentionPolicy`. Delivers: affiliate links, own-product checkout, provider-confirmed payment, expiring delivery link, refunds, content deals, privacy export/delete. Writes clicks, sales and money figures to U7 through `MetricsPort`.

**U7 Learning** — the projection and the loop. Owns: the derived `MetricsVault` tables (a projection, not a source-of-truth store), `Experiment`, `PlaybookEntry`, `PlanChange`. Delivers: the weekly analysis that names the weakest gate and the pattern behind it, one experiment, one proposed change, the Playbook entry, and the niche-change proposal that needs owner approval. It reads figures through `MetricsPort` as they are recorded, the decision record from U3, and proposes into U4; it never publishes, sells or reserves.

**U8 Console** — the screens. Owns no business record. Delivers: Create a project, Portfolio, Project, Approvals, Content studio, Business Brain, Settings, plus empty/loading/error/populated states and WCAG 2.1 AA. The Project screen's **Sales panel** is part of U8 but needs U6; the **Learning screens** need U7. Both are absent from a slice where U6 or U7 has not landed, and their absence is a stated screen state, not an error.

**U9 Operations** — operability. Owns no business record. Delivers: backup and restore drill, `npm run ci`, free-host deploy from `main`, health checks and alerts.

## Deployment model

All nine deploy as one Next.js application on free hosting. Units are modules with explicit interfaces, not separate services; a unit's tests run against the project plus the units it depends on. U9 is packaging around that deployable, not a running service.

## Boundaries

- **U1** owns identity, project records, the Instagram connection state and the audit; nothing else writes a session, project or secret.
- **U2** owns every model/video/image/search/render call, every reservation and every stored file.
- **U3** reads performance through the `MetricsPort` and writes its own `DecisionRecord`; it never calls Publisher, Shop, Ledger or the learning loop.
- **U4** owns content production and the approval item; it never publishes.
- **U5** is the only Instagram caller and the only writer of `InsightSnapshot`; a failure here cannot take down the console or the record.
- **U6** owns money and customer data; it records only provider-confirmed payment.
- **U7** owns the derived projection and the learning loop; it consumes facts recorded through `MetricsPort` and the decision record, and proposes through U4. It owns no source-of-truth store, no publish and no sale.
- **U8** is read/compose; every action is a command to a unit.
- **U9** is operability: backup, restore drill, CI, deploy, health.

## Implementation notes and constraints

- Tenancy is structural: every table, query, job payload and MediaStore key carries `projectId`; a missing scope fails a test (AT32).
- Ledger is the single reservation point; ProviderHub calls `reserve` before every provider call and no other unit reserves.
- An approval is bound to the content hash; any edit invalidates it and returns the item to Waiting.
- Caps: ₹500 lifetime across the portfolio, ₹10/day per project; at a cap the unit waits, asks the owner for one audited over-cap operation, or asks to raise the cap — it never downgrades quality silently.
- Live external calls are behind `MODEL_LIVE=1` / `INSTAGRAM_LIVE=1`; tests use the stub seam.
- No paid service, no recurring fee, no app-store build in version one.

## Walking skeleton

DAG-consistent path: **U1 → U2 → U3 → U4 → U5, with U8**. That is create a project (US1), see the portfolio (US2), get one researched brief and draft (US6, US7), approve it (US3), publish it (US8), see it on the console (US2, US4). U6 commerce, U7 learning and U9 operations are outside the slice. US16.1 (recover) is not part of the skeleton Bolt. Delivery Planning chooses whether and when to ship this slice first.

U8's declared edges to U6 and U7 cover the **Sales panel** and the **Learning screens** only. A U8 build for this slice compiles the screens backed by U1–U5 — Create a project, Portfolio, Project without the Sales panel, Approvals, Content studio and Brain — and neither of those two screen sets, so the skeleton needs no U6 or U7 code. U8 is not a finished unit until both land. Neither edge makes the slice depend on a unit it excludes.
