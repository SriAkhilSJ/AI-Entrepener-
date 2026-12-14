# Phase Check — Construction

A re-verification of the **whole MVP**, not just the code. The stage gates checked requirements → code. This checks the two links they cannot see: **scope → requirements**, and **the owner's expectation → scope**.

Date: 2026-12-12.

## Verdict

| Link | Verdict | Evidence |
|---|---|---|
| Scope → requirements | **FAIL — one item changed without a decision** | see §1 |
| Requirements → stories → code | **PASS** | 833 tests, 57 browser tests, cross-unit traceability 0 uncovered |
| Scope milestone 1 — "the software works" | **PARTLY MET** | it posts, drafts and reports; it does **not** pick the niche |
| Scope milestone 2 — "it earns" | **NOT MET** | no Razorpay key, no niche set, two selling gaps |
| Owner's expectation of "digital marketing" | **NOT MET** | no reels, no DMs — neither was ever in scope, both are expected |

## 1. The scope item that changed silently

The scope document says, twice:

> **S1 — Founder mind:** *"Chooses the niche angle, the product to sell, and the posts — decides like a startup CEO."*
> **Milestone one:** *"It picks a niche, produces content, publishes an approved post, and shows the result on the dashboard."*

The requirements stage recorded something narrower:

> **FR3.1** *"The owner sets the niche on first run, in their own words."*

Both are defensible. But **nobody asked the owner which one they wanted**, and the difference is the product's central claim: an AI that finds an opportunity, versus software that executes on one you name.

The traceability sensor passed because it traces requirements downward. It cannot see that a scope promise was reworded upstream of it. This is the one place where the framework's own verification was blind, and it is worth writing down.

**Consequence today:** the niche is a text box you must fill. Until you fill it, every run drafts for nobody. The AI never proposes one.

## 2. Scope → build, item by item

| # | Scope item | Built | Verdict |
|---|---|---|---|
| S1 | Founder mind: picks the niche angle, product, posts | angle and product **yes**; niche **no** | **PARTLY** |
| S2 | Instagram posting | yes, approved-only, one attempt | **MET** |
| S3 | Content production: posts and the thing sold | captions, hashtags, images, PDF products | **MET** (no video — never in scope) |
| S4 | A selling mechanism | Razorpay checkout, delivery link, refunds | **BUILT, UNVERIFIED** — no key |
| S5 | Sales dashboard | money first, one fold, export | **MET** |
| S6 | Daily approval round | queue, approve/edit/reject, time picker | **MET** |

Out of scope and still out: other users (X1), ads (X2), physical products (X3), other platforms (X4), legal/tax (X5), localisation (X6). **DMs and reels were never in scope** — they are not regressions, they are absences the owner did not know about.

## 3. The three questions the owner asked, and what the evidence says

| Question | Answer | Proof |
|---|---|---|
| Does it create nice content? | **Yes, for text and image** | a real call with the app's prompt produced a caption a reader can act on, and refused to invent a statistic |
| Does it take responsibility? | **Yes, where the rules reach** | R1–R7 fail closed; the model declined an unsourced claim on its own; the stop-loss is owner-only |
| How hooked is the content? | **Structurally, yes** | hook by situation, one concrete action, a checklist post, a listing that gives the angle somewhere to land |

What none of that proves is **earning**. That is milestone 2, and it is still open.

## 4. What must be true for milestone 2

| # | Needed | State |
|---|---|---|
| 1 | A niche, chosen by the owner (or proposed by the AI — a decision still to make) | **missing** |
| 2 | Razorpay keys in `.env` | **missing** |
| 3 | A buy link inside the listing's approved caption | **gap, code** |
| 4 | A price the owner can type | **gap, code** |
| 5 | A decision on DMs: draft-only, automated, or none | **undecided** |
| 6 | One real ₹1 sale, end to end | **not attempted** |

## 5. Recommendation

1. **Decide S1**: keep "the owner sets the niche" (fast, honest) or restore "the AI proposes three niches with evidence" (a real unit, and the product's promise). Do not leave it silently changed.
2. **Then the four small things**: keys, buy link, price, DM decision.
3. **Then one ₹1 sale.** That is the only test that proves the business, and no amount of green tests substitutes for it.

Reels and automated DMs are the next version's work, justified by the owner's own first weeks of figures rather than by opinion.
