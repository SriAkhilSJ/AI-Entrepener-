# Scope Document — 261217-first-rupee

Upstream inputs: `intent-statement.md`, `feasibility-assessment.md`, `constraint-register.md` (and `raid-log.md`).

## Evidence classification

- **Verified findings:** the fences, boundaries, budgets and platform constraints below come from `intent-statement.md` (owner answers) and `constraint-register.md` (sourced platform/regulatory facts).
- **Estimates:** none; priority scores are qualitative.
- **Assumptions:** the 30-day window is sufficient to show one stranger paying once the live accounts/keys exist; owner can provide the accounts and keys.
- **Recommendations:** the must-have/nice-to-have split, dependency map and risk-first sequencing are recommendations for the owner (Q2/Q3/Q6 answers confirm or delegate them).
- **Unknowns:** recording of exact Meta review steps, live publishing limit, DPDP obligations after 13 May 2027 (see `raid-log.md`).

## Minimum viable scope (owner Q1 answer A)

The thin end-to-end loop for one owner and one Instagram business:
**research → offer and price → create content → owner approval queue → publish one approved post → measure → one evidence-based change → playbook.**

Success remains: one stranger pays real money for the offered PDF/template and receives the product, with a payment record, a delivery confirmation, and the owner's confirmation that the payer is a stranger and the payment came through this Instagram loop, all within 30 days of the first published post (`intent-statement.md`).

## In scope (version one)

| Capability | Priority (owner Q2) | Notes / source |
|---|---|---|
| Research demand, competitors and gaps with real sources | Must-have (A) | Real sources required per `intent-statement.md`; evidence-based |
| Offer and price choice; content creation (captions, images, carousels, reels) with self-evaluation | Must-have (B) | Owner Q6 B: no reels with audio in version one; audio/motion reels are nice-to-have (Q2 E) |
| Owner approval queue, publish to Instagram, measure reach/saves/clicks/sales, propose one evidence-based change, keep a playbook | Must-have (C) | Nothing public without owner approval (constraint RC-04) |
| Payment (Razorpay) and delivery of the PDF/template product | Must-have (D) | Razorpay 2% + GST per successful transaction; evidence record in playbook |
| Permissions: No Permission / Ask Every Time / Allow Once / Allow Automatically | Must-have | Per long-term product intent (`intent-statement.md` Q14) and AI checks permissions before consequential actions |
| Cost guardrails: ₹10/day model cap, ₹500 lifetime cap; no paid ads/services/recurring fees | Must-have | Constraint TC-07, TC-09; `intent-statement.md` fences |
| One owner, one Instagram business; free hosting; Instagram only | Must-have | Constraint OC-01, TC-07, `intent-statement.md` Q8 |

## Out of scope (locked — owner Q6 answer B, based on option A)

- Multi-user, multi-project, or extra user accounts; building beyond one user until version one has earned money (`project.md` Forbidden M3).
- Paid advertising (organic Instagram only).
- DM automation or automatic replies (replies stay manual or draft-only).
- Other social platforms (Instagram only).
- Paid services, paid hosting, recurring fees; paid cloud accounts / AWS.
- App-store build.
- **Reels with audio/motion in version one** (nice-to-have for later; Q2 E and Q6 B).
- Multiple offers and deeper analytics (nice-to-have for later; Q2 E).
- Fabricated numbers or revenue; any public action without owner approval.

## Capability dependencies (owner Q3 answer C — delegated to research; recommendation)

```
PU-01 Accounts, keys & connections (Instagram professional + Meta app, model API, Razorpay)
        │
        ├── PU-10 Cost guardrails (₹10/day, ₹500 lifetime)
        │
PU-03 Research & offer ──► PU-04 Content creation & self-evaluation
        │                          │
        │                          ▼
        │                  PU-02 Owner approval queue & permissions
        │                          │
        │                          ▼
        │                  PU-05 Publishing & measurement (Graph API)
        │                          │
        └───────────────► PU-06 Payment & delivery (Razorpay + PDF/template)
                                   │
                                   ▼
                         PU-07 Evidence-based change & playbook
```

- The approval queue is a hard dependency for publishing; payment and delivery are required before the first rupee can count.
- PU-01 (accounts/keys) blocks the live path; work before it exists runs against stub seams (team Testing Posture).

## Sequencing (owner Q4 answer A — risk-first / walking skeleton)

Build the **smallest live slice first** (walking skeleton per `team.md`): connect → draft → approve → publish one post → record. This proves the riskiest path (live publishing + payment) early, then features are added on top: research and offer depth, content breadth, measurement, evidence-based change and playbook. This matches `team.md` Walking Skeleton and `build-vs-buy.md` (build the core loop).

## Timeline and deadline (owner Q5 answer A)

- Only deadline: the **30-day verdict window** measured from the first published post; the payment date and delivery confirmation must both fall within 30 days.
- No other hard deadlines. Live path start waits on the owner's accounts and keys (`feasibility-assessment.md`).

## Scope-vs-timeline check

The must-have loop fits the 30-day window provided: (a) the owner obtains the accounts/keys before go-live, (b) free hosting and normal owner approval cadence (2 batch approvals/week, ~3 posts/week) hold, (c) model calls stay within ₹10/day and ₹500 lifetime caps. If accounts/keys are delayed, the clock does not start until the first published post.

## Value stream

| Stage | Capability | Buyer/owner outcome |
|---|---|---|
| Understand | Research demand, competitors, gaps with real sources | A niche-backed offer that fits the Hindi/Hinglish buyer |
| Decide | Offer, price, content plan | A low-priced PDF/template proposal with reasoning |
| Create | Captions, images, carousels, simple reels (no audio/motion in v1) + self-evaluation | Ready content the owner can approve |
| Approve | Owner approval queue + permissions | Owner stays the only approver of public items |
| Publish | Instagram Graph API publishing of approved items | Public post; proof of delivery |
| Measure | Reach, saves, clicks, sales | Evidence of what happened |
| Improve | One evidence-based change; playbook; pivot on failure | Learning kept and the loop gets better |

## Constraints traceability

See `constraint-register.md` (TC, OC, RC, BC IDs) and `raid-log.md` for risks, assumptions, issues and dependencies. All scope decisions respect the owner's fences: nothing public without approval, ₹500 lifetime and ₹10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue.
