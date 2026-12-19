# Rough Mockups — Wireframes & Information Architecture

Upstream inputs: `intent-statement.md`, `scope-document.md`, `intent-backlog.md`.

## Evidence classification

- **Verified findings:** the owner's answers to Q1–Q6 (`rough-mockups-questions.md`) fix the screens, hierarchy, responsive stance and WCAG 2.1 AA baseline; fences and scope come from `intent-statement.md` / `scope-document.md`.
- **Estimates:** none; layouts are low-fidelity concept wireframes.
- **Assumptions:** the owner uses a desktop browser for review and a phone for quick approvals; the existing repo's styles/component conventions are reusable.
- **Recommendations:** wireframe structure, states and copy notes are proposals for the refined mockups / build stages.
- **Unknowns:** exact brand colours/typography (follow the repo's existing component styles per Q4 B).

## Information architecture (owner Q3 answer A)

```
Owner app (signed-in; landing screen after sign-in = Queue)
+-- Queue            <- primary action: approve / reject / edit proposals (LANDING)
+-- Dashboard        <- status of the loop
+-- Research & Offer <- demand/competitor research, offer + price proposal
+-- Published & Metrics <- published items, reach, saves, clicks, sales
+-- Playbook         <- what was learned, decisions with evidence, payment confirmation
+-- Settings         <- permissions, caps, account connections
Public product page (buyer) <- offer, price, Razorpay pay button, delivery download
```

- **Landing screen after sign-in is Queue** (also the home link target); every screen reachable within 1–2 clicks from Queue (flat hub-and-spoke, matching the owner's Q3 A). Dashboard is a secondary status view reachable from the top navigation.
- One primary action per screen.

---

## Screen 1 — Owner sign-in

```
+--------------------------------------------------------------+
| [header]  AI Founder                             [nav none]  |
+--------------------------------------------------------------+
|                                                              |
|   Sign in to your owner account                              |
|   +------------------------------------------------------+   |
|   | Email or owner passkey  ___________________________ |   |
|   +------------------------------------------------------+   |
|   [ Sign in ]  (one primary button)                          |
|   Error line (plain language) if invalid                     |
|                                                              |
+--------------------------------------------------------------+
```
- Primary action: Sign in. On success the owner always lands on **Queue**; a first-run owner (no accounts connected yet) sees the setup card on Queue's empty state with the ordered four-step checklist (details also on Dashboard/Settings).
- States: default; loading (button progress); error (wrong credentials — plain message, field kept); empty (no connected accounts yet — there is no sign-up path here; explain and point to the first-run setup on Queue).
- Accessibility note: `h1` "Sign in"; landmarks header/main/footer; keyboard entry point = first input; labels above fields; visible focus on input and button.

## Screen 2 — Queue (landing screen / primary screen)

```
+--------------------------------------------------------------------+
| [header: AI Founder] [nav: Queue | Dashboard | Research & Offer |  |
|           Published & Metrics | Playbook | Settings]               |
+--------------------------------------------------------------------+
| h1  Content queue                       [Filter: Pending v]        |
| "2 batch approvals a week - nothing goes public without your OK"   |
| +----------------------------------+ +----------------------------+ |
| | Card: Post proposal #1           | | Card: Post proposal #2     | |
| | Type: Carousel - 3 slides        | | Type: Caption + image      | |
| | Preview thumbnails               | | Preview thumbnail          | |
| | AI reasoning (why this)          | | AI reasoning (why this)    | |
| | [Approve] [Reject] [Edit]        | | [Approve] [Reject] [Edit]  | |
| | status: Pending                  | | status: Pending            | |
| +----------------------------------+ +----------------------------+ |
| [ (first-run) "Finish setup to start: 1) connect accounts (4 steps),] |
| [  2) save permissions/caps in Settings, 3) accept the offer on   ] |
| [  Research & Offer." No proposals appear until ALL are done.     ] |
| [ (empty) No proposals yet - the loop will add drafts here ]       |
+--------------------------------------------------------------------+
```
- Primary action: **Approve** (per item). Reject and Edit are secondary.
- States: first-run (setup card: connect accounts/keys in 4 ordered steps, save permissions and caps in Settings, accept the offer on Research & Offer; no proposals appear until all of these are done); empty ("No proposals yet" + how drafts arrive); loading (skeleton cards); success (approved item moves to "Approved - publishing" with visible status); error (publish blocked - plain reason + retry); partial (long captions truncate with "Show more"; many items page/summarise).
- Each card shows type, preview, reasoning, timestamp; approval is per item.

### Reject confirmation (dialog opened by Reject)

```
+----------------------------------------------+
| Reject this proposal?                        |
| It will not be published. You can edit it    |
| later from the Rejected list.                |
| Reason (optional): [ ______________________ ]|
| [Cancel]   [Reject proposal]                 |
+----------------------------------------------+
```
- Reject does not delete the proposal; it moves to status "Rejected" with the optional reason if given (the dialog has a Reason (optional) field), and stays visible under the filter "Rejected".
- Keyboard: focus trapped in the dialog; Escape cancels; focus returns to the card's Reject button on close.

### Edit proposal (state of the Queue card)

```
+------------------------------------------------------------------+
| h1  Edit proposal #1                                             |
| Caption:    [ editable text area ............................. ] |
| Media note: [ replace image / add slide - notes .............. ] |
| Price (if offer): [ Rs __ ]                                      |
| [Save and resubmit]   [Cancel]                                   |
| Saving moves the item back to Pending and re-runs self-evaluation|
+------------------------------------------------------------------+
```
- Editing changes caption text, media selection/order, or the price note only.
- On **Save and resubmit**: the item returns to `Pending`, self-evaluation re-runs, and a fresh owner approval is required before publish (nothing is published without approval after an edit).
- States: editing; saving (loading); save error (plain field error); success toast "Saved - back in queue for your approval".
- Accessibility note for Queue + dialogs: `h1` "Content queue" / "Edit proposal"; landmarks header/nav/main/footer; keyboard entry point = Skip-to-content link then first card's Approve button; labelled buttons; status by text not colour; focus moves to an aria-live status message after actions.

## Screen 3 — Dashboard

```
+--------------------------------------------------------------------+
| [header + nav]                                                     |
+--------------------------------------------------------------------+
| h1  Loop status              [First-run setup: step 1 of 4]        |
| +--------------+ +------------------+ +-------------------------+ |
| | Stage:       | | Next action      | | Spend today             | |
| | Research ->  | | Review 2 queued  | | Rs ___ / Rs 10 (cap bar)| |
| | Offer -> ... | | [Go to Queue]    | | Lifetime: Rs ___ / 500  | |
| +--------------+ +------------------+ +-------------------------+ |
| BANNER (the ONE host of the cap-reached state):                    |
|  Daily: "Daily model cap (Rs 10/day) reached - paused until        |
|   tomorrow (resets at midnight)."                                  |
|  Lifetime: "Lifetime model cap (Rs 500) reached - the loop stops;  |
|   this cap never resets and cannot be raised."                     |
| 30-day window: day 0 of 30 (starts at first published post)        |
| Recent activity list (published, measured, suggested change)       |
+--------------------------------------------------------------------+
```
- Primary action: go to the next queued item (link to Queue).
- **First-run setup (ordered, also shown on Settings):**
  1. Create an Instagram professional (Creator/Business) account in the Instagram app (outside the app) -> then Settings > Connections > Instagram > Connect.
  2. Create a Meta app with Instagram Login and content publishing permission (outside the app) -> Settings > Connections > Instagram > Connect.
  3. Get a model-provider API key -> Settings > Connections > Model API > Connect.
  4. Create a Razorpay merchant account and keys -> Settings > Connections > Razorpay > Connect.
  Each step shows its status (done / pending) and where it is connected; the next step is highlighted.
- States: empty (no accounts/keys yet -> ordered checklist + "what you need before go-live"); loading (skeleton cards); success; error (account disconnected banner with plain reason); partial (spend unknown shown as "unknown", never as Rs 0); **daily cap reached** (banner: paused until tomorrow, resets at midnight); **lifetime cap reached** (banner: loop stops; this cap never resets and cannot be raised).
- Accessibility note: `h1` "Loop status"; landmarks header/nav/main/footer; keyboard entry point = Skip-to-content link; progress bars have text equivalents; headings in order.

## Screen 4 — Research & Offer

```
+--------------------------------------------------------------------+
| [header + nav]                                                     |
+--------------------------------------------------------------------+
| h1  Research & Offer                                               |
| Niche: Hindi/Hinglish Instagram selling (owner-confirmed)         |
| +----------------------------------------------------------------+ |
| | Offer proposal: "Low-priced PDF guide/template"                | |
| | Price: Rs ___   Buyer: creators & aspiring founders (India)    | |
| | Why: reasoning + cited sources list (links)                    | |
| | [Accept offer]  [Propose another]                              | |
| +----------------------------------------------------------------+ |
| Demands - Competitors - Gaps  (citation links, dated)              |
+--------------------------------------------------------------------+
```
- Primary action: Accept offer (or propose another).
- States: empty (no research yet -> run research); loading; success; error (source fetch failed - shows what loaded and what did not); partial (no fabricated numbers; unknowns labelled).
- Accessibility note: `h1` "Research & Offer"; landmarks header/nav/main/footer; keyboard entry point = Skip-to-content then sources list; links descriptive.

## Screen 5 — Published & Metrics

```
+--------------------------------------------------------------------+
| [header + nav]                                                     |
+--------------------------------------------------------------------+
| h1  Published & Metrics                                            |
| +----------------------------------------------------------------+ |
| | Published post #1 - date/time - [View on Instagram]            | |
| | Reach ___ - Saves ___ - Clicks ___ - Sales ___                 | |
| | (values show "not yet measured" when unknown)                  | |
| +----------------------------------------------------------------+ |
| ALERT (when delivery failed):                                      |
| "Payment received - delivery failed"  [Retry delivery]             |
| Payment received: Rs ___ on __ - offer ___                         |
| Delivery confirmation: [pending / recorded / failed]               |
|   [Resend download link]  (recovery while delivery is pending)     |
| Payer is a stranger [ ]   Came through this Instagram loop [ ]     |
| [Confirm stranger/loop evidence]   (records owner confirmation)    |
| SUGGESTED CHANGE SLOT (always ONE suggestion, never a second):     |
| "Try ___ because ___"  [Accept] [Skip]                             |
| 30-DAY VERDICT (when the window ends with no sale; REUSES the same |
| single slot above and replaces it - never shows a second suggestion)|
| "30 days ended with no sale. Evidence: ... Suggested change: ..."  |
|  [Accept suggested change]  [Decline]                              |
+--------------------------------------------------------------------+
```
- Primary action: review the one suggested change on this screen ([Accept] [Skip]); when a payment exists, confirm the stranger/loop evidence so the playbook can record verified first-rupee evidence. The Playbook is the read-only record of the decision.
- States: empty (nothing published yet -> explain first post starts the window); loading; success; error (metrics unavailable - last updated time + retry); partial (metric missing shown as unknown, never 0); **payment received / delivery confirmation pending** (buyer has a payment record but has not opened/downloaded the file yet — delivery confirmation is shown as pending, **not recorded**; recovery = [Resend download link] and wait for the buyer to download; the evidence record never reads as complete before delivery); **payment received / delivery failed** (this screen, Published & Metrics, is the ONE home of the "Payment received - delivery failed" alert with [Retry delivery]); **30-day no-sale verdict** (at the end of the 30-day window with no sale the owner sees the verdict message, the evidence summary and one suggested change in the SAME single suggestion slot — the verdict replaces whatever the slot showed and never displays a second suggestion; [Accept suggested change] records the change with its evidence and applies it to the next loop iteration; [Decline] records the decision to keep the current approach).
- Accessibility note: `h1` "Published & Metrics"; landmarks header/nav/main/footer; keyboard entry point = Skip-to-content then first post's link; numbers have text labels and units; checkboxes have visible labels.

## Screen 6 — Playbook

```
+--------------------------------------------------------------------+
| [header + nav]                                                     |
+--------------------------------------------------------------------+
| h1  Playbook                                                       |
| What we learned - Decisions with evidence - Next experiment        |
| - 2026-__: decision ___ because (evidence: source / metric)        |
| First-rupee evidence                                               |
| - Payment record: Rs ___ on __ for offer ___  [recorded]          |
| - Delivery confirmation: [pending / recorded: buyer downloaded __] |
| - Owner stranger/loop confirmation: [pending / confirmed by ___]   |
| - Timing: payment + delivery within 30 days of first post [yes/no] |
+--------------------------------------------------------------------+
```
- Read-only record view; the owner's confirmation action lives on Published & Metrics (Screen 5); delivery confirmation shows "pending" until the buyer opens/downloads the file, then is recorded automatically (Screen 8).
- No Export action in version one (not traced to the scope).
- States: empty ("Nothing recorded yet"); loading; success; error; partial (long entries collapse with "Show more").
- Accessibility note: `h1` "Playbook"; landmarks header/nav/main/footer; keyboard entry point = Skip-to-content then first entry; headings in order.

## Screen 7 — Settings (permissions, caps & connections)

```
+--------------------------------------------------------------------+
| [header + nav]                                                     |
+--------------------------------------------------------------------+
| h1  Settings                                                       |
| Permissions (internal actions only):                               |
|   ( ) No Permission            AI does nothing until you start it  |
|   ( ) Ask Every Time           AI asks before each internal step   |
|   ( ) Allow Once               one named internal action only      |
|   (o) Allow Automatically      internal steps run within the caps  |
|   Public actions (post, reply, list, sell) ALWAYS need your        |
|   approval in the Queue. No mode changes that.                     |
| Cost caps: Rs 10/day - Rs 500 lifetime (read-only progress)        |
| Connections:  Instagram [Connect]                                  |
|               Model API [Connect]                                  |
|               Razorpay [Connect]                                   |
| [Save]                                                             |
+--------------------------------------------------------------------+
```
- Permission modes apply **only to internal, non-public actions** (running research, drafting content, model calls within caps). **Every public action (post, reply, list, sell) always requires the owner's per-item approval in the Queue, regardless of the mode selected.**
- Primary action: Save.
- States: default; loading; success toast; error (invalid setting - field-level plain error); empty connections (clear setup checklist with the ordered steps from Dashboard).
- Accessibility note: `h1` "Settings"; landmarks header/nav/main/footer; keyboard entry point = Skip-to-content then first radio group; fieldsets/legends for permission and connection groups; helper text explains each mode in plain language.

## Screen 8 — Public product page (buyer)

```
+--------------------------------------------------------------------+
| [header: offer name]                                               |
+--------------------------------------------------------------------+
| h1  <Offer title - Hinglish PDF guide>                             |
| What you get - Price Rs ___ - Delivery promise                     |
| [ Pay Rs ___ with Razorpay ]  (one primary CTA)                    |
| After payment: on-page success state with download link            |
| Support / FAQ (plain language)                                     |
+--------------------------------------------------------------------+
```
- Primary action: Pay with Razorpay.
- **Post-payment states:**
  - **Payment succeeded + delivery ready:** "Payment received - thank you. [Download your PDF/template]" (on-page download link). Delivery confirmation is recorded when the buyer opens/downloads the file.
  - **Payment succeeded + delivery failed:** "Payment received. Your download link could not be prepared. We have your payment record; the owner has been notified. [Retry]" and the owner sees the "Payment received - delivery failed" alert with [Retry delivery] on **Published & Metrics** (the single screen that hosts the alert).
  - **Payment failed/cancelled:** plain message, retry; nothing delivered; no payment recorded.
- States: default; paying (loading); success + delivery ready; payment succeeded + delivery failed; payment failed; partial (offer not yet published -> a single defined "coming soon" page, no 404 alternative).
- `h1` offer title; landmarks header/main/footer; keyboard entry point = Skip-to-content then Pay button; focus visible; price and action labelled in text.

## Responsive behaviour (owner Q5 answer A)

- Mobile-first stacking: single column; cards full width; primary action button at the bottom of each card/section; navigation collapses to a menu/top bar; touch targets >= 44x44 px.
- Tablet/desktop: two-column card grid in Queue; nav shows all items.
- Cross-screen states: empty / loading / success / error / partial wireframed for every screen above.

## Accessibility baseline (owner Q6 answer B)

- WCAG 2.1 AA baseline: keyboard operable, visible focus, labels above inputs, 4.5:1 text contrast, 44x44 touch targets, status never by colour alone, plain-language errors; no formal audit in version one.
