# User Flow — 261217-first-rupee

Upstream inputs: `intent-statement.md`, `scope-document.md`, `intent-backlog.md`, `wireframes.md`.

## Evidence classification

- **Verified findings:** the happy-path flow and screens come from the owner's Q1–Q3 answers in `rough-mockups-questions.md`; fences from `intent-statement.md`.
- **Estimates:** none.
- **Assumptions:** the owner signs in on a desktop browser for review; the buyer arrives from the Instagram post link.
- **Recommendations:** error paths, setup flow and recovery actions are the agent's proposal.
- **Unknowns:** exact sign-in method (owner account) and the final copy.

## Primary persona

**The Owner** — one owner account; non-technical; approves public items in two weekly batches; cares about seeing the AI's reasoning before approving and earning the first real rupee. (Source: `intent-statement.md`, `stakeholder-map.md`.)

**The Buyer** — a content creator or aspiring founder in India who uses Hindi/Hinglish; arrives from a published Instagram post; pays via Razorpay and receives the PDF/template. (Source: `intent-statement.md`.)

## First-run setup flow (owner starts with no accounts)

```
[Sign in (owner)] -> [Queue landing screen: first-run setup card with ordered checklist]
      |
      v
  Step 1: Create Instagram professional (Creator/Business) account (in Instagram app)
          -> Settings > Connections > Instagram > Connect
  Step 2: Create Meta app with Instagram Login + content publishing permission
          -> Settings > Connections > Instagram > Connect
  Step 3: Get model-provider API key (within caps)
          -> Settings > Connections > Model API > Connect
  Step 4: Create Razorpay merchant account + keys
          -> Settings > Connections > Razorpay > Connect
      |
      v
[Set permissions and caps in Settings] -> [Save]
      |
      v
[Research & Offer: review the niche/offer proposal and cited sources] -> [Accept offer]
      |
      v
[Queue is ready for proposals]
```

- On every sign-in the owner lands on **Queue**; a first-run owner sees the setup card on Queue's empty state with the ordered checklist (details also on Dashboard/Settings).
- Each step shows done / pending and where it is connected; the next step is highlighted.
- The live path cannot publish or take payment until steps 1–4 are complete; research/drafting can be stubbed until then.
- The offer must be accepted on Research & Offer before content proposals appear in the Queue.

## Core user flow — owner happy path (owner Q2 answer A)

```
[Owner signs in]
      |
      v
[Queue -- LANDING SCREEN (first-run shows setup card)]
      |  if no offer accepted yet: go to Research & Offer
      v
[Research & Offer: review niche/offer proposal + cited sources -> Accept offer]
      |
      v
[Queue: pending proposals (previews + AI reasoning)]
      |  primary action: Approve on an item
      v
[System publishes the approved item via Instagram Graph API]
      |  status: Approved -> Publishing -> Published (or error with plain reason)
      v
[Published & Metrics: reach, saves, clicks, sales -- "not yet measured" when unknown]
      |  one evidence-based suggestion appears in the single suggestion slot
      |  owner clicks [Accept] or [Skip] on Published & Metrics
      v
[Playbook: read-only record of the decision + evidence + suggested change]
      |
      +--> loop continues (next proposal) until a stranger pays within 30 days
```

Flow spec (per `ux-guide.md` format):

| Element | Detail |
|---|---|
| Flow | Owner reviews the niche/offer, approves and publishes content, then accepts or skips the evidence-based change |
| Trigger | Owner opens the app (or responds to the approval batch reminder) |
| Step 1 | Sign in screen -> owner signs in -> **Queue** (landing screen; first-run shows the setup card) |
| Step 2 | If no offer is accepted yet: Research & Offer -> owner reviews the niche/offer proposal and cited sources -> clicks **Accept offer**; only then does the Queue receive proposals |
| Step 3 | Queue -> owner reads a proposal (preview + reasoning) -> clicks Approve (or Reject/Edit) |
| Step 4 | Approve -> system queues publication -> status updates to Publishing -> Published |
| Step 5 | Published & Metrics -> owner sees reach/saves/clicks/sales, and the one suggested change in the single suggestion slot -> owner clicks [Accept] or [Skip] here (NOT on Playbook) |
| Step 6 | Playbook -> shows the recorded decision and evidence (read-only); loop repeats |
| Success outcome | An approved post is live and measured; the playbook shows decisions with evidence; nothing went public without approval |
| Error paths | Publish failed -> plain message in Queue card ("Not published: <plain reason>") with Retry; metrics unavailable -> last-updated time + Retry; Instagram disconnected -> Settings shows Reconnect; no keys/accounts -> Queue first-run setup card / Dashboard ordered setup checklist |

## Edit and reject flows (Queue)

```
Approve:  Pending --[Approve]--> Approved --(publish)--> Publishing --> Published
             |                                              |
             |                                              +--> Publish error -> Retry
             |
Reject:   Pending --[Reject]--> confirm dialog ("Reject this proposal? It will not be published.")
             |                         +--> [Cancel] -> stays Pending
             |                         +--> [Reject proposal] -> Rejected (reason, recoverable)
             |
Edit:     Pending/Rejected --[Edit]--> Edit proposal (caption, media note, price note)
             --[Save and resubmit]--> self-evaluation re-runs --> Pending (fresh owner approval needed)
```

- A rejected proposal remains in the "Rejected" list; the owner can edit it and resubmit it to Pending.
- An edited proposal always returns to Pending for fresh approval and re-runs self-evaluation; nothing is published from an edit without approval.

## Permission modes vs public approval fence

- Permission modes (No Permission / Ask Every Time / Allow Once / Allow Automatically) cover **internal, non-public actions only**: running research, drafting content, model calls within the caps, preparing proposals.
- **Every public action — post, reply, list, sell — always requires the owner's per-item approval in the Queue, regardless of the mode.**
- Edge cases: No Permission = AI does nothing until the owner triggers an internal action; Ask Every Time = AI asks before each internal step; Allow Once = one named internal action only; Allow Automatically = internal steps run within the caps and still create proposals for the Queue.

## Buyer flow — from post to delivery

```
[Instagram post/reel with link] -> [Public product page: offer, price, what you get]
      -> [Pay Rs ___ with Razorpay]
      -> payment succeeded + delivery ready:
             "Payment received - thank you. [Download your PDF/template]" (on-page link)
             -> buyer opens/downloads file -> delivery confirmation recorded
             -> delivery confirmation PENDING while buyer has not opened/downloaded yet:
                owner sees delivery confirmation as pending (not recorded) on Published & Metrics/Playbook
                recovery: [Resend download link] and wait for the buyer to download
      -> payment succeeded + delivery failed:
             "Payment received. Download link could not be prepared. The owner has been notified. [Retry]"
             -> owner sees the "Payment received - delivery failed" alert with [Retry delivery] on Published & Metrics
      -> payment failed/cancelled:
             plain message + try again; nothing recorded as paid
```

- How the product reaches the buyer: an on-page download link shown after Razorpay confirms payment (no email needed for version one).
- Records written to the Playbook / Published & Metrics: payment record (amount, date, offer), delivery confirmation (pending until the buyer opens/downloads, then recorded), and the owner's confirmation that the payer is a stranger and the payment came through this Instagram loop (confirmed on Published & Metrics with checkboxes and a "Confirm stranger/loop evidence" button). The evidence record stays pending until delivery actually happens; the owner can resend the download link while pending.

## Error and edge flows (recommendations)

| Condition | Screen | What the owner sees | Recovery |
|---|---|---|---|
| No accounts/keys yet | Queue (first-run setup card; full checklist details also on Dashboard/Settings) | Ordered first-run setup checklist (4 steps) and where each connects | Complete steps 1–4, save permissions/caps in Settings, accept the offer on Research & Offer, return to Queue |
| Proposal rejected | Queue | Status "Rejected"; optional reason if entered in the reject dialog's Reason (optional) field; item not published | Edit proposal and "Save and resubmit" -> back to Pending with fresh approval |
| Proposal edited | Queue | Status returns to "Pending"; self-evaluation re-runs | Owner approves the updated proposal |
| Publish fails (Meta API limit, container expired, PPA) | Queue / card | Plain message with reason; item stays unpublished | Retry; if limit reached, wait or reschedule |
| Daily model cap reached (Rs 10/day) | Dashboard (the ONE host of the cap banner) | "Daily model cap (Rs 10/day) reached - paused until tomorrow (resets at midnight)." | Wait for the daily reset at midnight; the loop resumes on its own |
| Lifetime model cap reached (Rs 500) | Dashboard (the ONE host of the cap banner) | "Lifetime model cap (Rs 500) reached - the loop stops; this cap never resets and cannot be raised." | The loop stops; the owner decides next steps within the cap (no automatic raise) |
| Payment received, buyer has not downloaded yet | Published & Metrics / Playbook | Delivery confirmation shown as **pending** (not recorded); owner can [Resend download link] | Resend the link / wait for the buyer to open the file; evidence stays incomplete until delivery is confirmed |
| Payment received but delivery failed | Buyer page + Published & Metrics | Buyer: plain message + Retry; owner sees the "Payment received - delivery failed" alert with [Retry delivery] on Published & Metrics | Retry delivery; if it persists, owner follows up with the buyer |
| Payment pending confirmation of stranger/loop | Published & Metrics / Playbook | Evidence checklist shows "Owner confirmation: pending" | Owner ticks stranger + loop checkboxes and clicks Confirm |
| No sale in 30-day window | Published & Metrics (hosts the verdict state; reuses the single suggestion slot) | "30 days ended with no sale. Evidence: ... Suggested change: ..." in the same single suggestion slot (never a second suggestion) with [Accept suggested change] [Decline] | [Accept suggested change] records the change with its evidence and applies it to the next loop iteration; [Decline] records keeping the current approach |
| Permission set to No Permission / Ask Every Time / Allow Once / Allow Automatically | Queue / Settings | Modes affect internal steps only; every public item still waits in Queue | Change permission in Settings; approval in Queue never skipped |

## Information architecture outline

`Queue (landing/home) - Dashboard - Research & Offer - Published & Metrics - Playbook - Settings` for the owner; `Public product page` for the buyer. Flat hub-and-spoke; one primary action per screen; all screens reachable within 1–2 clicks from Queue (owner Q3 answer A). Sign-in lands on Queue in both this flow and `wireframes.md`. The screen is consistently named **Published & Metrics** in the IA, navigation, heading and flows.

## Accessibility notes

Keyboard-operable flows, visible focus, plain-language errors, status communicated by text (not colour alone); WCAG 2.1 AA baseline with no formal audit in version one (owner Q6 answer B). Screen-level notes are in `wireframes.md`.
