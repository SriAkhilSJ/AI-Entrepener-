# User Flow — AI Entrepreneur

Covers the primary owner flows. The visual reference is [`mockup.html`](./mockup.html).

## Flow 1 — Open the app and clear the queue (primary)

```
Open app
  └─ Portfolio (all projects, combined money, reach, weakest gate, 4 waiting)
       ├─ Click "4 approvals" or the Approvals nav
       └─ Approvals (cross-project queue)
            ├─ See the Fitness reel, the AI Tools carousel, the Fitness plan change, the Digital listing
            ├─ Read the caption, the #ad disclosure and the real /go link
            ├─ Approve ──▶ scheduled publish ──▶ published ──▶ reach/clicks recorded
            ├─ Edit ─────▶ editor ──▶ approve ──▶ scheduled
            └─ Reject ───▶ one line of reason ──▶ next run redrafts from it
```

**Rule:** one decision per item; a plan change is an item; the portfolio's "4 approvals" and the sidebar badge read the same queue.

**Success:** the owner clears the queue in under two minutes and nothing publishes without a decision.

## Flow 2 — Create a project

```
New project
  └─ Choose a starting mode
       ├─ Mode A: new business
       │    ├─ Type a niche OR pick one of three the AI proposes (buyer + offer + source)
       │    └─ AI researches and may challenge the niche (evidence, not opinion)
       └─ Mode B: existing account
            └─ Connect a professional account ──▶ AI reads posts, reels, insights, offers
  └─ Choose the business model
       ├─ Affiliate
       ├─ Digital product
       ├─ Content creation
       └─ Both (default recommendation: affiliate first)
  └─ Connect Instagram (or leave it "not connected" — the project cannot publish)
  └─ First run ──▶ Business Brain ──▶ research ──▶ strategy ──▶ first drafts
```

**Rules:** the niche is set here and changes only when the owner approves a change. A project without its own Instagram account stays not connected.

## Flow 3 — Ask the Brain why

```
Project ──▶ Brain panel
  ├─ Owner asks: "The affiliate campaign isn't generating sales. What should we change first?"
  ├─ Brain reads: clicks, sales, click-outs, content performance, program terms
  ├─ Brain answers with evidence and confidence
  ├─ Brain prepares one change (a plan change), not ten
  └─ Owner approves ──▶ the change applies from the next run
```

**Rule:** a claim without a fetched source or a measured fact is refused. The Brain never invents a number.

## Flow 4 — Failure and pivot

```
Weekly analysis
  └─ Weakest gate identified (impressions → engagement → clicks → visits → sales)
       └─ Change ONE thing:
            ├─ offer
            ├─ format
            └─ angle
       └─ Record why ──▶ keep going ──▶ measure next week
       └─ After three failed changes ──▶ ask the owner
       └─ Niche change ──▶ propose with evidence ──▶ owner approves
```

**Hard stop:** **₹500 lifetime across the portfolio** and **₹10/day per project**; the daily cap resets at 00:00 IST. They are shown on the portfolio Brain card, the project rail and the Brain screen. At ₹500 the machine stops and says so; nothing else pauses the business.

## Flow 5 — Content to approval

```
Content studio
  └─ Pick an idea from the playbook / research
       ├─ Reel (Canva template or Gemini Omni Flash) ──▶ 10s preview
       ├─ Carousel (Canva) ──▶ 6 slides
       └─ Image (Canva / Gemini) ──▶ 1080×1350
  └─ Caption: disclosure line 1, hook line 2, hashtags
  └─ Send for approval ──▶ queue
  └─ Owner approves each item on the Approvals screen ──▶ scheduled publish
```

## Flow 6 — Pause and resume

```
Project ──▶ Pause
  ├─ stop new public actions and scheduled publishes
  ├─ keep memory, campaigns, analytics, credentials, history
  └─ in-flight actions finish safely
Project ──▶ Resume
  ├─ restore state, reconcile pending jobs
  ├─ check the Instagram connection
  └─ continue permitted workflows
```

**Rule:** pausing never deletes project data and never disconnects the account.

## Review corrections

- **Edit:** Edit opens the item; saving returns it to `waiting` for a fresh Approve. An edit never reuses the old approval.
- **Affiliate:** an affiliate commission is a commission confirmed by the provider report; it is not a sale, has no delivery and owes no refund.
- **Connection:** a disconnected project cannot publish; it shows a banner and a Reconnect action.
- **Owner absence:** accepted risk for v1 — if the owner does not open the app, the queue waits; there is no nudge outside the app.

## Error and empty states

| Situation | What the owner sees |
|---|---|
| No projects | One panel: "Create your first project" with Mode A / Mode B |
| Queue empty | "Nothing waiting — the next run is at 04:00 IST" |
| Instagram disconnected | A banner naming the connection and a "Reconnect" action; publishing is disabled |
| Publish failed | The item stays, with the plain reason and a retry |
| Model out of budget | "The daily cap is reached; it resumes tomorrow" |
| Lifetime cap reached | "The ₹500 lifetime cap is reached; drafting and publishing stop. The record is kept." |
| Brain has no answer | "I don't have enough measured data yet" — never a guess |
