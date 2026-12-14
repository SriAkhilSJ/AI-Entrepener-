# What we are actually building — a re-definition

Written after the owner pushed back: *"An AI which independently makes money and improves itself through digital marketing. It's not as easy as you are thinking."*

This document exists because the workflow's own artifacts describe something narrower than the intent. It is the honest delta.

## 1. The intent, stated properly

> **An AI that runs a business: it finds something to sell, sells it, keeps what it learns, and gets better at it — with the owner as the safety layer, not the operator.**

Four properties, and each is a test:

| # | Property | The test that proves it |
|---|---|---|
| P1 | **It finds the opportunity** | it proposes a niche and an offer, with evidence, unprompted |
| P2 | **It runs the loop** | sense → decide → produce → distribute → convert → deliver → measure, daily, without the owner typing |
| P3 | **It improves itself** | it changes one variable, measures it, keeps or reverts — and its playbook grows with evidence |
| P4 | **It earns** | a stranger pays, and the money is visible |

## 2. What was actually scoped and built

The scope document (S1–S6) and the requirements describe a **supervised content-and-sales machine**:

- it drafts, posts, reads, analyses, proposes changes and stops itself;
- **but** every public action needs the owner's approval (a deliberate safety rule);
- **and** the niche is typed by the owner (FR3.1), not found;
- **and** the selling mechanism was built but never configured.

So P2 is **partly** true, P1 is **false**, P3 is **thin**, P4 is **false today**.

**This is not a failure of the code. It is a failure of the definition.** The workflow was told "build the machine that does marketing"; it was never told "build the machine that finds the business". Those are different products, and only the second one is what the owner meant.

## 3. The delta, honestly
| The intent needs | What exists | What's missing |
|---|---|---|
| find the niche | a text box | market scan, three candidate niches with a buyer, an offer and a source for each, and an approval step |
| run the loop | drafting, posting, reading, analysing, stop-loss | **DMs** (the close), **reels** (the reach), price experiments, an offer that can change |
| improve itself | a playbook of counts, one plan change a week | **content attributes** stored per post (hook type, format, length, CTA) so learning can attribute; an **experiment engine** (hypothesis → one variable → measure → keep/revert); a **reflection** step that writes lessons with evidence |
| earn | checkout, delivery, refunds built | keys, a buy link inside the approved caption, a price the owner can set, one real ₹1 sale |
| do it "independently" | daily operation without the owner | the approval rule is the fence: nothing public happens without a tap. Autonomy must be **earned in levels**, not switched on |

## 4. The autonomy ladder — the honest way to "independently"

| Level | What the AI may do alone | What still needs the owner | Where we are |
|---|---|---|---|
| **L0** | nothing | everything | — |
| **L1** | draft, analyse, propose | every post, reply, listing | **here** |
| **L2** | post approved *types* within policy (e.g. replies to comments), after the owner's standing rule | new offers, prices, first-of-a-kind posts | next |
| **L3** | run one experiment at a time inside a budget, and revert its own loss | changing the niche, spending beyond the cap | the real goal |
| **L4** | propose and run new offers, hire its own tools | the money ceiling and the stop-loss | v2+ |

Each level needs its own guardrails and its own evidence. Jumping to L4 is how these projects lose someone's account or their ₹500.

## 5. What "improve itself" actually requires (the part that is hard)

Not a bigger model. Five mechanisms:

1. **Attribute every post** — hook type, format, length, CTA, topic, time. Without this, learning is guessing.
2. **One experiment at a time** — a hypothesis, one changed variable, a measured outcome, a keep or a revert.
3. **A reflection step** — after the weekly read, write *why* something worked into the playbook, with the numbers beside it.
4. **A wider action space** — reels, DMs, price, offer. A loop that can only change captions learns slowly.
5. **Trust that widens** — the approval fence relaxes per category as evidence accumulates, never globally.

## 6. Affiliate marketing is a different business model, and it matters| | Own product (built) | Affiliate (not built) |
|---|---|---|
| what you make | the file | nothing |
| what you earn | the full price | a commission |
| what you must build | manufacture, delivery, refunds, storage | a link, a disclosure, a click count |
| risk | a product nobody wants | platform terms, and no asset |
| speed to first rupee | slower | **faster** |

An affiliate item is *easier* for an autonomous agent — no manufacture, no delivery, no refunds — and it is already half-built: the `link` kind, the `/go/<token>` redirect, the click-out record and the payer field all exist. What's missing is disclosure, the affiliate URL at draft time, and the attribution of a commission.

**It may be the fastest path to P4** (a real rupee), and it can run beside the own-product path rather than replacing it.

## 7. The re-definition, in one line

> Not "a tool that posts for you", but **an operator that finds an opportunity, runs a daily business loop, experiments on itself with evidence, and earns — inside a fence the owner widens as trust is earned.**

## 8. What this means for the next unit

Not more content polish. In order:

1. **The earning path** — keys, buy link in the caption, price field, one ₹1 sale. Proves P4 is possible at all.
2. **Attribute + experiment** — the mechanisms in §5.1–3. This is what makes P3 real.
3. **Niche discovery** — P1. Three candidates with evidence, owner picks.
4. **Wider action space** — affiliate links first (cheapest, half-built), then reels, then DMs.

Content quality (voice file, editor pass, slop filter) is a multiplier on all of it, not a substitute for any of it.

## 9. Correction — it does not stop; it pivots

The owner's correction: *"Not stopping. Improving."*

The stop-loss as built pauses the machine after four zero-sale weeks and asks the owner to choose "change the niche" or "stop". That is a halt dressed as a safety feature, and it contradicts P3: an agent that improves itself **changes** when it is failing; it does not wait to be told.

**The corrected rule:**

| Trigger | Old behaviour | Corrected behaviour |
|---|---|---|
| four weeks, no sale | pause; owner picks change or stop | **pivot**: change exactly one of niche, offer, format or angle, record the hypothesis and the evidence, and continue on the next run |
| money ceiling reached (₹500 lifetime) | run refused | **stop** — the only hard stop, and it is the owner's money, not the AI's judgement |
| owner says stop | pause | stop |
| three consecutive pivots with no improvement | — | **escalate**: one plain summary to the owner naming what was tried and what it recommends, and continue unless they stop it |

So the machine has exactly **one** hard stop (the budget) and **one** human stop (the owner). Failing to sell is a reason to change strategy, never a reason to idle.

The honest guarantee survives: the loss is still capped at ₹500, no debt, no name damage. What changes is that the cap is the only thing that stops it.

## 10. Affiliate is a v1 revenue path, not a v2 idea

The owner's correction: *"Affiliate market — not added."*

An affiliate item earns without making anything, which makes it the fastest route to P4 and the cheapest thing to add:

| Piece | State |
|---|---|
| the `link` queue kind | **exists** |
| `/go/<token>` redirect with a stored target | **exists** |
| the click-out record, attributed to a post | **exists** |
| the paying platform field | **exists** |
| the affiliate URL available at draft time | **missing** |
| a disclosure line ("this is an affiliate link") | **missing** |
| commission recorded as money (separate from product sales) | **missing** |

Three small gaps. Affiliate therefore belongs **in v1**, beside the product path, and it should be the first thing that earns — because it needs no manufacture, no delivery and no refunds.

