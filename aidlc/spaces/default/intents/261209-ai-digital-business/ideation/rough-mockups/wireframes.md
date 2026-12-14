# Wireframes — AI Entrepreneur

**Visual mockup:** [`mockup.html`](./mockup.html) — open it in a browser. Dark, professional, six screens with working navigation.

## Sources

- [intent] `ideation/intent-capture/intent-statement.md` — one user, Instagram, owner approves, ₹100–500.
- [scope] `ideation/scope-definition/scope-document.md` — the full platform, multi-project, business model chosen at creation.
- [backlog] `ideation/scope-definition/intent-backlog.md` — the 36 proto-Units this UI serves.

## Design intent

- **Strong, not decorative.** Charcoal surface, deep red and glowing crimson, champagne-gold hairlines, Cormorant Garamond display, high contrast. The owner should read money and pending work in one glance.
- **Portfolio first.** The app opens on all businesses, not one. The owner sees combined money and the one thing that needs them.
- **Approval is the centre.** Every screen that can produce something public has a visible queue and a clear approve path.
- **The Brain is a panel, not a chat app.** It sits beside the numbers inside a project and shows its evidence.

## Design tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#080708` | page (charcoal) |
| `--panel` | `#141113` | panels |
| `--line` | `#2b2024` | borders |
| `--text` | `#f3eded` | primary text |
| `--muted` | `#a89ba0` | secondary text |
| `--crimson` | `#ff2e4d` | action, attention, glow |
| `--crimson-2` | `#ff7086` | hover, secondary accent |
| `--deep-red` | `#7a0f1a` | gradients, depth |
| `--blood` | `#a31424` | pressed / dark gradient |
| `--bone` | `#efe4d2` | money numerals |
| `--champagne` | `#d8b98a` | positive delta |
| Type | Cormorant Garamond (display serif) + Inter (body) + JetBrains Mono (tables) | — |
| Gold | `#c9a96a` hairlines, eyebrows, small labels | — |
| Radius | 16px panels, 11–13px controls | — |

## Screen 1 — Portfolio

**Purpose:** the owner's cockpit. What do I own, what is it making, and what needs me now?

```
┌────────────┬──────────────────────────────────────────────────────────────┐
│ AI ENTRE.  │ Workspace / Portfolio          [ + New ] [bell] [avatar]      │
│            ├──────────────────────────────────────────────────────────────┤
│ Portfolio ●│ WEDNESDAY · 12 DECEMBER                                      │
│ Projects   │ Good evening, Sri. 👋                                         │
│ Brain  AI  │ Your AI business portfolio is running well.                    │
│ AI Activity│ ┌────────┬────────┬────────┬────────┐                        │
│ Analytics  │ │Revenue │Profit  │Active  │Leads   │                        │
│ Approvals 4│ │₹18,420 │₹15,270 │3 / 4   │2,430   │                        │
│ Notif.     │ └────────┴────────┴────────┴────────┘                        │
│ Brain card │ ┌──────────────────────────────┬───────────────────────┐      │
│ Owner      │ │ Your projects (rows)         │ AI Business Brain     │      │
│            │ │ [thumb] name · followers     │ orb + chat input      │      │
│            │ │ tags · revenue · toggle      │ Always ready          │      │
│            │ │ …                            ├───────────────────────┤      │
│            │ │ Revenue overview (area)      │ Today's AI activity   │      │
│            │ │ Project performance (donut)  │ Upcoming actions      │      │
│            │ └──────────────────────────────┴───────────────────────┘      │
└────────────┴──────────────────────────────────────────────────────────────┘
```

**Regions:** `aside` navigation, `header` top bar (project action, bell, avatar), `main` with the greeting `h1`, KPI strip, project-list panel, two charts, right rail (Brain, activity, actions).
**Hierarchy:** greeting → KPI strip → Your projects → charts + rail.
**Brain card:** shows the portfolio budget `₹486 / ₹500 lifetime` under the chat input.
**Accessibility:** one H1; each project row is labelled; the start/pause toggle has an aria-label; status uses a dot **and** a text label; charts carry `role="img"` and a label; focus ring is crimson.
**States:** empty (one "Create your first project" panel), loading (skeleton rows), error (a banner naming the failed read, not a blank screen).

## Screen 2 — Project overview + Business Brain

**Purpose:** run one business. See performance, clear the queue, ask the Brain why.

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ sidebar      │ Workspace / Fitness Affiliate / Overview  [ + New project]│
│              ├──────────────────────────────────────────────────────────┤
│              │ [F] Fitness Affiliate  [Affiliate]   [Active ●] [Open IG] │
│              │ Tabs: Overview Brain Research Strategy Affiliates Content… │
│              │ ┌────────┬────────┬────────┬────────┐                     │
│              │ │Revenue │Reach   │Clicks  │Conversions│                  │
│              │ └────────┴────────┴────────┴────────┘                     │
│              │ ┌────────────────────────────┬──────────────────────┐     │
│              │ │ Approval queue             │ Business Brain       │     │
│              │ │ [reel] title      Open    │ [AI] evidence        │     │
│              │ │ [carousel] …               │ [You] question       │     │
│              │ │ [link] …                   │ [AI] plan + evidence │     │
│              │ │ Content performance (table)│ [ ask… ]             │     │
│              │ └────────────────────────────┴──────────────────────┘     │
└──────────────┴──────────────────────────────────────────────────────────┘
```

**Regions:** `main` with project `h1`; tab list; KPI cards; queue; performance table; `aside` Brain panel.
**Accessibility:** the tab list is a `tablist`; the Brain panel has a labelled input; the queue actions are buttons with the item name in context; keyboard can reach Open first.
**States:** queue empty ("Nothing waiting — the next run is at 04:00"), Brain thinking (a single "reading the numbers…" line, no fake answer), publish failure (the item shows the plain reason and a retry).

**Approval entry point:** the queue's action is **Open**, not Approve. It opens the item on the Approvals screen, where the caption, the `#ad` disclosure and the AI's reason are visible. Screen 3's cards use **Open** the same way. Batch approve lives on Approvals and writes one decision per item.

**Instagram:** a named panel in the project rail — connected (`@freed_om8442`, token expiry), token-expiring, reconnecting, reconnect-failed. `[Open IG]` opens this panel, not the platform.

**Budget:** the project rail and the Brain show `Portfolio ₹486 / ₹500 lifetime` and `This project ₹10/day · resets 00:00 IST`; a lifetime-cap-reached message is defined.

## Screen 3 — Content studio

**Purpose:** one idea, three formats, one queue. See the reel, the carousel and the image before they go out; each is its own decision on the Approvals screen. The studio's cards use **Open**, never Approve.

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ sidebar      │ Workspace / Fitness Affiliate / Content studio             │
│              ├──────────────────────────────────────────────────────────┤
│              │ Content studio                          [ + New draft ]    │
│              │ Playbook: text hook · 10s · CTA at 6s                     │
│              │ ┌──────────────┬──────────────┬──────────────┐            │
│              │ │ Reel preview │ Carousel     │ Image        │            │
│              │ │ ▶ 10s        │ 6 slides     │ quote card   │            │
│              │ │ Open         │ Open         │ Open         │            │
│              │ └──────────────┴──────────────┴──────────────┘            │
│              │ (2 columns at ≤1180px, 1 on phone)                        │
└──────────────┴──────────────────────────────────────────────────────────┘
```

**Accessibility:** each preview has a text label and a format line; play is decorative (the action is **Open**); approval happens only on the Approvals screen; the disclosure line is shown in the caption preview, not hidden.
**States:** rendering (progress on the card), render failed (plain reason + retry), opened (the item moves to Approvals), approved (after the Approvals decision the card shows "scheduled").

## Screen 4 — Business Brain (futuristic)

**Purpose:** the centrepiece. Show that the Brain is always aware of every business, and let the owner interrogate it.

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ sidebar      │ Workspace / Business Brain                                │
│              ├──────────────────────────────────────────────────────────┤
│              │ ┌───────────────┐  BUSINESS BRAIN · ALWAYS AWARE        │
│              │ │   ( crimson   │  “It knows the business.”              │
│              │ │     orb )     │  4 projects · ₹18,420 · 4 pending       │
│              │ │  rings pulse  │  weakest gate: clicks → sale            │
│              │ └───────────────┘                                        │
│              │ ┌──────────────────────────────┬──────────────────────┐  │
│              │ │ Conversation                 │ Signals              │  │
│              │ │ [You] which business first?  │ market    ████████   │  │
│              │ │ [AI] Fitness. evidence…      │ content   ██████     │  │
│              │ │ [AI] what I would not do…    │ offer     ██         │  │
│              │ │ [ ask… ]                     │ budget    █████████  │  │
│              │ │                              │ Memory / Last decision│  │
│              │ └──────────────────────────────┴──────────────────────┘  │
└──────────────┴──────────────────────────────────────────────────────────┘
```

**Visual language:** a glowing crimson core with three slow rings, a faint scanline, telemetry bars, and a compact conversation. The orb is decorative; the content is real memory and measured facts.

**Accessibility:** the orb is `aria-hidden`; the heading is one `h1`; the conversation is a labelled region; the ask input is labelled; `prefers-reduced-motion` stops the rings and pulse.

## Screen 5 — Approvals (cross-project)

**Purpose:** the one place anything public is approved, across every business.

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ sidebar      │ Workspace / Approvals                                    │
│              ├──────────────────────────────────────────────────────────┤
│              │ ACROSS ALL PROJECTS                                      │
│              │ Approvals                                                │
│              │ 4 items waiting · oldest 2h                              │
│              │ ┌──────────────────────────────────────────────────────┐ │
│              │ │ [reel] Fitness · caption preview · disclosure #ad    │ │
│              │ │        link /go/…          [Approve] [Edit] [Reject] │ │
│              │ │ [carousel] AI Tools · caption preview · no link      │ │
│              │ │ [plan change] Fitness · offer switch · evidence      │ │
│              │ │ [listing] Digital · ₹99 · PDF · checkout /buy/7dr    │ │
│              │ └──────────────────────────────────────────────────────┘ │
│              │ By project: Fitness 2 · AI Tools 1 · Digital 1 · Finance 0
└──────────────┴──────────────────────────────────────────────────────────┘
```

**Rules:** one decision per item; a plan change is an item; a rejection needs one line of reason; the queue reads every project's pending items. This is the entry the portfolio's "4 approvals" link opens.

## Screen 6 — Create a project

**Purpose:** choose the niche and the business model at creation.

```
┌──────────────────────────────────────────────┐
│ Create a project                          ×  │
│ Starting mode [Mode A: new business] [Mode B: existing account]
│ Project name  [ Fitness Affiliate        ]   │
│ Niche         [ Home workouts for beginners ]│
│ BUSINESS MODEL                               │
│ [Affiliate] [Digital product]                │
│ [Content creation] [Both ✓ recommended]      │
│ [ ] Connect an Instagram professional account now
│                         [Cancel] [Create]    │
└──────────────────────────────────────────────┘
```

**Rules:** the first step is the starting mode — **Mode A** (new business: name, niche) or **Mode B** (connect an existing professional account first; the AI reads its posts, reels, insights and offers). Then the owner chooses Affiliate / Digital product / Content creation / Both. The niche is set here and changes only with owner approval. A project without its own Instagram account stays not connected and cannot publish.

## Review corrections (from the product-lead review)

- **Instagram connection (R-01):** the project's Instagram panel shows the connected handle, token expiry and a **Reconnect** action; a disconnected project shows a banner and cannot publish. The first-run connect step is part of Create project.
- **Listing approval (R-02):** the Approvals queue includes a **listing card** — what is sold, the price, what the buyer receives and the checkout link. Approving prepares the product; publishing waits for the Instagram connection.
- **Niche source (R-03):** the owner types the niche, or the AI proposes three with a buyer, an offer and a source. The choice is the owner's; changing it needs approval.
- **One approval surface (R-04):** the portfolio has no per-item approve/reject; every decision happens on the Approvals screen after the owner reads the caption and the reason.
- **Lifetime money (R-05):** the revenue KPI shows the month **and** the lifetime total.
- **Affiliate money (R-06):** a commission is shown as "commission confirmed" from the provider report; it is not a sale, has no delivery and owes no refund.
- **Edit semantics (R-07):** an edit returns the item to waiting; the old approval is never reused.
- **Empty and loading states (R-08):** the activity log has an empty state ("no activity yet") and the dashboard figures have a loading skeleton.
- **Owner absence (R-09):** accepted risk for v1 — no nudge outside the app; the queue waits. A daily nudge is version two.

## Responsive behaviour

| Width | Behaviour |
|---|---|
| >1180px | 4 KPI columns, 2-column project/queue + Brain rail, 3-column studio |
| 1000–1180px | 2 KPI columns, one column with the Brain below, 2-column studio, search hidden |
| 760–1000px | Sidebar stays visible; queue cards compact; studio 2 columns |
| <760px | Sidebar becomes an off-canvas drawer with a menu button; 1 column everywhere; studio 1 column; project revenue stays on the row; Brain panels size to content |
| <520px | KPI strip becomes one column; the business-model grid becomes one column |

## What the mockup does not prove

It is a visual and interaction mockup, not the app. Numbers are illustrative. The real screens read project records, the approval queue and money facts; nothing here is wired to a database.
