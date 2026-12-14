# v1 Execution Plan — first rupee (revision 2)

Revised after the product-lead review returned NOT-READY with ten findings. Every change below answers one of them.

**Owner:** the person. **Executor:** the AI agent, with batch approval. **Horizon:** 30 days to a verdict, one deadline.

---

## 1. The funnel, corrected

Instagram captions do **not** carry clickable links. The old plan routed clicks through the caption; it was unmeasurable. The real path:

```
reel → profile → bio link → our page → affiliate redirect → the product page → payment
```

| Step | Where it is measured |
|---|---|
| reel seen | reach, non-follower reach |
| profile opened | profile visits |
| bio link tapped | our page's first request, recorded as a click-out |
| offer page seen | our page's offer view |
| paid | the provider's own record |

**One destination, always.** The bio link points at `/go/<token>`, which records the click and redirects to the current offer. One offer at a time, so the number means something.

## 2. Objective and thresholds

**One metric: money received** — not "a commission", because affiliate payouts sit behind a minimum and a lock window. Before day 0 the owner records the program's **payout minimum, lock window and reporting delay**; until then O4 is "pending", never "zero".

| # | Outcome | Threshold by day 30 | If missed |
|---|---|---|---|
| O1 | posts published | ≥ 12 | the cadence failed; fix the approval loop, not the content |
| O2 | non-follower reach | ≥ 1,000 cumulative | format or niche is wrong → change format first |
| O3 | profile visits | ≥ 100 | the hook is wrong → change the first two seconds |
| O4 | bio-link taps | ≥ 30 | the CTA or the offer page is wrong |
| O5 | **money received** | ≥ ₹1 | the offer is wrong → change the product, keep the content |

**These are the only numbers that end the attempt.** If O2–O4 pass and O5 fails by day 30, the attempt ends: the offer was wrong and a second product is a new experiment, not a continuation.

## 3. Day 0 — before any content

| # | Task | Owner | Gate |
|---|---|---|---|
| D1 | the niche, in one sentence | the person | **G0** |
| D2 | one affiliate product in that niche, with its tracked link, payout minimum and lock window recorded | the person | **G0** |
| D3 | profile: picture, name field with the niche in it, bio with the disclosure, one link | the agent proposes, person approves | **G0** |
| D4 | three proof posts (who this is for, what it solves, what is coming) | the agent | — |
| D5 | the offer page behind the bio link | already built (`/go/<token>`) | — |
| D6 | the reel renderer: **motion video**, not a slideshow | build work | blocks day 1 |

**Nothing is scheduled until G0 passes.** The 30-day clock starts the day the first post goes live, not today.

## 4. The schedule — 3 posts a week, batched

| Day | Post | Approval |
|---|---|---|
| 1 | reel A | batch 1 |
| 3 | carousel | batch 1 |
| 5 | reel B | batch 1 |
| 8 | reel C | batch 2 |
| 10 | carousel | batch 2 |
| 12 | reel D | batch 2 |
| 15 | **read 1 — craft only** | — |
| 15–28 | continue, applying what read 1 showed | batch 3, 4 |
| 29 | **read 2 — the verdict** | — |

**Two batch approvals a week, not eight single ones.** One approval covers the next three posts. If the owner is unavailable for more than five days, the agent **pauses publishing** and says so — it never posts unapproved.

**Three posts a week, not five.** A fresh account posting near-identical AI content on a fixed cadence is what automation detection flags. Variation is a safety measure, not a style choice.

## 5. Format specs

### Reel — motion, not slideshow
| Element | Spec |
|---|---|
| length | 8–12 s |
| motion | every frame moves: pan, zoom, or a text reveal — a static slide with a caption is a carousel, not a reel |
| text | hook in the first 2 s, three beats, CTA |
| audio | a voiceover line or a licensed-free track |
| size | 1080×1920 |

### Carousel — 6 slides, 1080×1350
Hook at thumbnail size → one idea per slide → the checklist → the offer.

### Caption, every post
1. **line 1: the disclosure** — `#ad` / `Advertisement` — because ASCI requires it per post and it must not be buried
2. line 2: the hook that survives "… more"
3. 3–5 niche hashtags
4. no claim without a named source

## 6. What the reviews at day 15 and day 29 are allowed to decide

| Read | May decide | May **not** decide |
|---|---|---|
| day 15 | a craft defect: a hook that does not land, a caption that is cut off, a broken link | whether the niche or the offer works — 4–6 posts is not evidence |
| day 29 | the verdict, against the thresholds in §2 | anything without the numbers above |

## 7. Account safety

| Risk | Control |
|---|---|
| automation detection on a fresh account | 3 posts a week, varied formats, varied posting times, real motion, no identical template twice in a row |
| affiliate disclosure missed | it is line 1 of every caption, inside the text the owner approves |
| an account restriction | the recovery step is written down before it happens: stop publishing, read the notice, appeal once, tell the owner in one sentence |
| a leaked token | the token is pasted in the app, encrypted at rest, never in a file or a log |

## 8. Dependencies and their owners

| # | Needed | Owner | Blocks |
|---|---|---|---|
| D1 | the niche | the person | everything |
| D2 | the affiliate product + link + payout terms | the person | O5's observability |
| D3 | Razorpay keys | the person, 5 minutes | the own-product path only |
| D4 | buy link inside the approved caption | build | the own-product path |
| D5 | price field on the card | build | the own-product path |
| D6 | the reel renderer | build | day 1 |

The affiliate path needs **D1, D2, D6** only. The own-product path needs all six.

## 9. Out of scope for these 30 days

Paid ads, DM automation, other platforms, a second niche, the SaaS/harness generalisation, and any unit that does not move O1–O5.

## 10. Sources

- ASCI Influencer Guidelines (in force 15 Apr 2021) — per-post disclosure; a bio disclosure is not sufficient.
- Meta branded-content / paid-partnership policy.
- Posting frequency and format mix: Kontentino 2026; Buffer (9.6M posts) 2026; InfluenceFlow 2026.
- Reels reach non-followers; carousels earn saves: Wavevision 2026; PostQuickAI 2026.
- 30-day minimum before judging: Wavevision (Instagram's second-chance re-serve).
- Commission bands, digital products 20–50%: Influencer Marketing Hub 2026; ZocialComment 2026.
- Instagram native affiliate for Reels, launched Mar 2026 incl. India: Later, 2026.
