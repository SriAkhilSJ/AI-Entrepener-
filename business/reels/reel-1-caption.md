# Reel 1 — Slow replies lose customer interest

_Status: LOCAL TEST DRAFT · 2026-12-17 · not published, not uploaded to Instagram, no queue item created._

## Deliverable

| Field | Value |
|---|---|
| Video | `business/reels/reel-1-slow-replies.mp4` |
| Source (HTML animation) | `business/reels/reel-1-slow-replies.html` |
| Render script | `business/reels/render-reel.mjs` |
| Format | 1080×1920 (9:16), H.264 `avc1`, yuv420p, 24 fps, 408 frames, 17.0 s |
| Size | 1,535,342 bytes (~1.5 MB), 722 kbps |
| Audio | None yet — add natural phone voiceover or Instagram-native licensed audio before posting |
| Honesty label | "FICTIONAL SHOP EXAMPLE" visible throughout; shop "Maya Boutique" and chat are mock, not customer proof |
| Cost | ₹0 (local Playwright Chromium capture + local ffmpeg) |

## On-screen sequence

| Time | Visual | Text |
|---|---|---|
| 0.0–2.35s | Navy hook, DM notification card slides in | "Customer asks price… / you reply hours later?" + Maya Boutique "Hi, price for this kurti?" |
| 2.3–5.0s | Mock DM chat opens; customer typing → message pops in | "Orders. Packing. Calls…" |
| 5.0–8.3s | Chat sits unanswered; "2 hours later…" chip | "Customer may move on." |
| 8.3–10.75s | Composer shows "Typing a ready reply…" dots | "Keep the conversation moving." |
| 10.75–13.35s | Green READY REPLY bubble pops in, "✓ Delivered" | "Hi! This kurti is ₹899. Want the available sizes?" / "Answer + next step." |
| 13.35–17.0s | Navy CTA end card, pulsing button | "FREE 5-REPLY SAMPLER" / "Want ready-to-use replies for your shop DMs?" / **DM SAMPLE →** / "5 free replies · English + Hinglish" / "AI FOUNDER · @FREEDOM.RAW" |

Disclaimer on end card: "Fictional shop example. Replies must match your real stock, prices & policies."

## Caption (ready for owner review)

```
Running a small shop means handling customers, stock, packing and DMs at the same time.

A few ready-to-use replies can make answering easier — without sounding robotic.

Want 5 sample Instagram DM replies for your shop? DM SAMPLE.

Fictional shop example for illustration. Replies must match your real stock, prices & policies.
```

**CTA:** DM `SAMPLE` → owner sends `business/free-5-reply-sampler.md` after approval.
**Primary metric to watch:** qualified DM SAMPLE requests from small-shop owners (plus saves/shares and 3-second hold in Instagram Insights).

## Still needed before anything goes public

1. Owner reviews the video on a phone full-screen.
2. Add audio — record the voiceover on your phone or add an Instagram-native licensed track inside the Reel editor. (Video currently has no audio stream.)
3. Separate explicit owner approval for this exact Reel.
4. Publishing path decision: the live app queue currently creates image posts/listings, not Reels — this Reel would be uploaded manually by the owner or wired in later after the manual test.
5. Keep the ₹299 paid listing unpublished / not purchase-ready until UPI + PDF delivery exist (per mentor review).
6. Optional: revise the 30-reply product rule per mentor feedback ("confirm actual stock/policy before sending", change unconditional "Yes, COD is available" to confirm-first). Not done yet.

## Suggested voiceover (15–17s, if owner records it)

> "Customer asks the price… and you reply hours later? Between orders, packing and calls, DMs slip. A ready reply saves the day — 'Hi! This kurti is ₹899. Want the available sizes?' Answer, then next step. Want 5 free replies for your shop DMs? Just DM SAMPLE."

## Render command

```bash
node business/reels/render-reel.mjs business/reels/reel-1-slow-replies.html business/reels/reel-1-slow-replies.mp4 24
```
