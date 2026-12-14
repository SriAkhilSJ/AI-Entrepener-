# Bolt Plan — AI Entrepreneur

A **Bolt** is one build pass over a piece of the work, ending in something that runs and can be verified. Each Bolt here bundles one Unit of Work (a module of the single app) and ends at a checkpoint with `npm run ci` green. The sequence is fully topological — no Bolt jumps the dependency graph.

Sources: `inception/requirements-analysis/requirements.md` (FR1–FR12, NFR1–NFR11, AT1–AT38), `inception/user-stories/stories.md` (19 stories), `inception/refined-mockups/mockups.md`, `inception/domain-design/components.md` (18 components), `inception/units-generation/unit-of-work.md` (9 units), `inception/units-generation/unit-of-work-dependency.md` (the Unit DAG every edge below follows), `inception/units-generation/unit-of-work-story-map.md`, `inception/contract-design/contract-summary.md` (16 contracts), `inception/practices-discovery/team-practices.md`.

The DAG constrains the order: U1 → U2 → U3 → U4 → {U5 ∥ U6} → U7 → U8 → U9. Every Bolt below sits on an edge the DAG already allows.

The **walking skeleton** is the thinnest end-to-end slice: the smallest version that runs the whole way through and proves the pieces connect. Here it is Bolt 1 (U1), because the graph's first Unit is the only one with no dependency.

## Sequence

| # | Bolt | Unit | WSJF | Depends on | Kind |
|---|---|---|---|---|---|
| 1 | Foundation slice | U1 Foundation | 9.0 | — | service |
| 2 | Runtime and the money gate | U2 Runtime | 8.5 | Bolt 1 | service |
| 3 | Research and the Brain | U3 Brain | 5.0 | Bolts 1–2 | service |
| 4 | Content and approval | U4 Content | 6.0 | Bolts 1–3 | service |
| 5 | Instagram | U5 Instagram | 4.5 | Bolts 1–4 | service |
| 6 | Commerce | U6 Commerce | 4.5 | Bolts 1–4 | service |
| 7 | Learning loop | U7 Learning | 3.0 | Bolts 1–6 | service |
| 8 | Console | U8 Console | 5.5 | Bolts 1–7 | ui |
| 9 | Operations and launch | U9 Operations | 3.5 | Bolts 1–8 | packaging |

WSJF is Weighted Shortest Job First: (value + urgency + risk reduction) ÷ size. The scoring is explained in `risk-and-sequencing-rationale.md`.

Bolt 8 scores as high as it does because every screen is also the owner's only way to approve anything; it ships late in graph order but is not optional. Bolts 5 and 6 are independent of each other and would be parallelisable if execution were not serial.

## Checkpoint interface (before the console exists)

No Bolt before 8 has a browser screen, so each Bolt must leave something the owner can actually inspect. That is **`npm run ops -- status`**: one read-only command, run against the project store, that prints the state a Bolt has just built. It is not a new contract and it bypasses no rule — it reads through the same repositories and is refused without a project scope.

| After Bolt | `npm run ops -- status` shows |
|---|---|
| 1 | Projects with lifecycle state, reason and created time; the last 20 audit entries per project |
| 2 | Jobs with status, attempt, elapsed time and last error; portfolio and per-project caps with reserved and spent; open money exceptions and overages |
| 3 | Research runs, sources per claim, and the last decision record |
| 4 | Approval items with state, version and hash, plus any superseded item |
| 5 | Publications with their operation ref, provider id and reconciliation outcome; connection state |
| 6 | Sales, deliveries, refunds, clicks and their provider references |
| 7 | The projection's `asOf`, measured flag and the weakest-gate analysis |
| 8 | Superseded: the console shows all of it; `ops` remains as the fallback when the app will not load |
| 9 | Snapshot list, last drill result, readiness checks |

**The gate before the next Bolt starts.** A Bolt is accepted only when all five hold:
1. `npm run ci` is green, including the contract's critical test for that Bolt (C1 in Bolt 1, C5 in Bolt 2, C9 in Bolts 4–6).
2. `npm run ops -- status` shows the records the demo created, and nothing it should not.
3. The demo steps have been reproduced by the second builder on a fresh copy.
4. No open `MONEY_EXCEPTION`, no paused project left unexplained, no stale approval left Approved.
5. The owner has seen the demo and the `ops` output.

A Bolt that fails any of the five does not unblock the next one.

---

## Bolt 1 — Foundation slice (U1, walking skeleton)

**Units:** U1 Foundation — AuthGate, ProjectRegistry, Vault, Chronicle.
**Walking skeleton:** yes. It proves the app boots, authenticates, stores a project, records an audit trail and can be restored.

**Definition of Done**
- The owner signs in with the seeded account; an unauthenticated request is refused.
- A project can be created (name, niche, business model, autonomy mode), read back, paused and resumed; `Paused` keeps every record.
- Lifecycle uses the exact vocabulary `Not Started, Initializing, Active, Working, Waiting for Approval, Waiting for Trigger, Paused, Error`.
- The Instagram connection record is unique on the provider account id; a second project bound to the same account is refused with `ACCOUNT_ALREADY_BOUND`.
- A secret is encrypted at rest, decrypts for one call, and never appears in a log or an error.
- Every mutation writes a `Chronicle` entry; the audit list is readable.
- **Recovery mechanism, not C15:** the project store can be exported to an encrypted snapshot and re-imported by a scripted path, and the test suite proves a round trip restores every record. This establishes that the schema and the audit are recoverable and that a restore path exists. It does **not** take ownership of C15: scheduled snapshots, the 7-daily/4-weekly retention, the monthly drill and the restore API are U9's capability in Bolt 9. Bolt 1's snapshot is the mechanism Bolt 9 wraps.
- The checkpoint interface exists (see "Checkpoint interface" below): `npm run ops -- status` prints projects and audit entries for a project.
- `npm run ci` is green.

**Confidence hypothesis:** shipping this proves that tenancy (`projectId` on every call), the audit trail, the secret path and a working restore path actually hold under the real app shell — the four things every later Unit assumes.

**Expected demo:** sign in, create "Velona", pause it, resume it, open the audit list, export a snapshot and re-import it, and show `npm run ops -- status` listing the project and its audit entries.

---

## Bolt 2 — Runtime and the money gate (U2)

**Units:** U2 Runtime — AgentRuntime, ProviderHub, Ledger, MediaStore.

**Definition of Done**
- A job runs asynchronously with visible progress, a timeout and a bounded retry.
- Every provider call reserves first, settles after, and releases on failure; a call without a reservation is refused with `RESERVATION_REQUIRED`.
- The ₹500 lifetime and ₹10/day guards hold under concurrent attempts; `CAP_REACHED` names the cap and the remainder.
- A provider overage books the full actual, writes `OVERAGE` (and `HARD_LIMIT_BREACH` above 1.5×), pauses the project and blocks new reservations until acknowledged.
- An unreadable cost becomes an open `MONEY_EXCEPTION`, never a silent zero.
- A provider-side usage limit is proven to bound the monetary charge by test (the owner's verification condition).
- Media: project-scoped keys, a cross-project read is refused, a delivery link expires at 7 days or 5 downloads.
- No live provider call in tests (`MODEL_LIVE` off); the stub seam is used.
- `npm run ops -- status` prints jobs, caps (limit, spent, reserved) and any open money exception for a project.
- `npm run ci` is green.

**Confidence hypothesis:** shipping this proves the money path cannot overspend silently and cannot lose a charge — the claim the whole business model rests on.

**Expected demo:** a stubbed research call reserves ₹0.40, settles ₹0.37, and the caps read correctly; force an overage and watch the project pause.

---

## Bolt 3 — Research and the Brain (U3)

**Units:** U3 Brain — ResearchDesk, Brain.

**Definition of Done**
- A research run produces a report whose every claim names a source URL and an access time; a claim with no source is refused.
- A strategy is produced per project and a creative brief names its strategy id.
- The Brain answers "what should I post next and why" with the evidence and the sources behind it.
- A `DecisionRecord` is written per decision with objective, hypothesis, evidence, expected, actual and evaluation.
- The Brain reads performance through `MetricsPort`; when nothing is measured it says "not measured yet", not zero.
- `npm run ci` is green.

**Confidence hypothesis:** shipping this proves the AI's recommendations are grounded in citable evidence, not invented confidence.

**Expected demo:** ask the Brain for the next post; it names the weakest gate, shows three sources, and records the decision.

---

## Bolt 4 — Content and approval (U4)

**Units:** U4 Content — ContentStudio, ReviewDesk.

**Definition of Done**
- Content is produced for a brief: copy, image, carousel or reel, with the local renderer as the guaranteed path.
- An approval is bound to the content hash and the version; editing bumps the version and returns the item to Waiting.
- A stale hash is refused with `APPROVAL_STALE`; a superseded approval cannot publish.
- The approval item shows a preview and the exact version being decided.
- Queues exist for content, listing, DM reply, plan change, niche change and quality override.
- `npm run ci` is green.

**Confidence hypothesis:** shipping this proves nothing can reach the outside world on an approval that no longer matches what would be published.

**Expected demo:** generate a reel, approve it, edit one word, and watch the approval void itself.

---

## Bolt 5 — Instagram (U5)

**Units:** U5 Instagram — Publisher.

**Definition of Done**
- Connect, reconnect and a revoked token each resolve to a visible state.
- Publishing takes an authorization, re-verifies the hash, and writes the intent row before the call.
- A timeout reconciles over 10 minutes instead of posting twice; the operation marker is matched.
- Insights, comments and DM drafts arrive through the typed client; `InsightSnapshot` is written only here.
- A DM reply needs its own approval; nothing is sent without one.
- `npm run ci` is green; no live call in tests (`INSTAGRAM_LIVE` off).

**Confidence hypothesis:** shipping this proves the only public channel cannot double-post, cannot post unapproved content, and can be reconnected by the owner alone.

**Expected demo:** publish an approved post against the stub, kill the response mid-call, and show reconciliation finding the existing post instead of making a second.

---

## Bolt 6 — Commerce (U6)

**Units:** U6 Commerce — Shop, PrivacyDesk.

**Definition of Done**
- An affiliate link redirects through `/go/<token>` and records a click fact.
- A listing needs an approval; checkout requires the listing's `sell` authorization, so an unapproved price cannot be bought.
- A sale is recorded only after provider confirmation; a replayed webhook creates no second sale.
- A buyer gets a private expiring delivery link (7 days / 5 downloads); deleting the file with a delivered sale is refused.
- A refund needs a `refund` authorization bound to the sale and the exact amount.
- Privacy: export and delete work while the sale and refund records survive.
- `npm run ci` is green; no live payment call in tests.

**Confidence hypothesis:** shipping this proves money can only move against an approved listing or an owner-approved refund, and the numbers reconcile.

**Expected demo:** buy the approved product against the stub, replay the webhook, show one sale; then refund it with the owner's authorization.

---

## Bolt 7 — Learning loop (U7)

**Units:** U7 Learning — MetricsVault projection, LearningLoop.

**Definition of Done**
- Facts are recorded idempotently; a replayed `factId` writes nothing.
- The projection exposes `asOf` and `measured: false` when empty.
- The weekly analysis names the weakest gate and the pattern behind it, with the evidence.
- One change is proposed at a time; a niche change creates a `niche_change` review item and is never applied without approval.
- After three failed changes the system asks the owner instead of changing a fourth thing.
- `npm run ci` is green.

**Confidence hypothesis:** shipping this proves the system can learn from evidence without quietly changing the business.

**Expected demo:** with two weeks of stub data, the analysis says "reach is fine, saves are the weak gate", and proposes one format change for approval.

---

## Bolt 8 — Console (U8)

**Units:** U8 Console — every screen.

**Definition of Done**
- Portfolio, Approvals, Project (with Sales panel), Content studio, Business Brain, Create a project and Settings all render with empty, loading, error and populated states.
- Every action is a typed command; the console holds no business rule.
- The approval screen shows the version being decided and refuses a stale hash.
- WCAG 2.1 AA: keyboard reachable, visible focus, labelled controls, contrast on the charcoal/deep-red/gold palette.
- The Learning screens appear only once U7 is present; the Sales panel only once U6 is present.
- `npm run ci` is green.

**Confidence hypothesis:** shipping this proves the owner can run the whole business from one screen without a hidden rule anywhere else.

**Expected demo:** create a project, approve a post, watch it publish, open the Sales panel, ask the Brain — all from the console.

---

## Bolt 9 — Operations and launch (U9)

**Units:** U9 Operations — backup, CI, deploy, health.

**Definition of Done**
- **C15, in full:** encrypted snapshots on a schedule; retention of 7 daily plus 4 weekly; a monthly restore drill whose result is audited and alerts on failure; the restore path is owner-initiated and audited with the snapshot id.
- `npm run ci` is the merge gate and runs on every pull request.
- Deploy from `main` to the free host succeeds; `/api/health` and `/api/ready` respond correctly and expose no business data.
- `npm run ops -- status` prints the snapshot list, the last drill result and the readiness checks.
- The launch checklist records the rotated secrets, the ₹500 cap, `MODEL_LIVE=0`/`INSTAGRAM_LIVE=0` for the first deploy, and who approves the first public post.

**Confidence hypothesis:** shipping this proves the system can be operated and recovered by the owner alone, on free infrastructure, without a surprise bill.

**Expected demo:** break readiness, watch the alert fire, restore the last snapshot, deploy from `main`.

**Note on ownership:** Bolt 1 built and tested the *recovery mechanism* (export and re-import round trip). Bolt 9 owns and qualifies **C15 itself** — scheduling, retention, the drill and the restore API. Bolt 1 never claims C15.

---

## Traceability

Every Bolt maps to a Unit in `unit-of-work.md`, and every Unit to stories in `unit-of-work-story-map.md`. No Unit is split across Bolts, and no Bolt contains work not in the approved Unit list.
