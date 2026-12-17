# Reel 1 — Slow replies lose customer interest

_Status: LOCAL TEST DRAFT with sound · 2026-12-17 · not published, not uploaded to Instagram, no queue item created._

## Deliverable

| Field | Value |
|---|---|
| Video | `business/reels/reel-1-slow-replies.mp4` |
| Source (HTML animation) | `business/reels/reel-1-slow-replies.html` |
| Render script | `business/reels/render-reel.mjs` |
| Format | 1080×1920 (9:16), H.264 `avc1` + AAC audio, yuv420p, 24 fps, 513 frames, 21.5 s |
| Size | 2,140,404 bytes (~2.1 MB), 796 kbps |
| Voiceover | Free Edge TTS `en-IN-NeerjaExpressiveNeural`, rate +15%, trimmed + loudness-normalised to −16 LUFS (`mean −17.0 dB`, `max −1.5 dB`) |
| Honesty label | "FICTIONAL SHOP EXAMPLE" visible throughout; shop "Maya Boutique" and chat are mock, not customer proof |
| Cost | ₹0 (local Chromium capture + local ffmpeg + free Edge TTS; **no Omni Flash / Gemini / Flow / paid video call**) |

## On-screen + voiceover timeline

| Time | Visual | On-screen text | Voiceover line |
|---|---|---|---|
| 0.0–3.0s | Navy hook, DM notification card slides in | "Customer asks price… / you reply hours later?" + Maya Boutique "Hi, price for this kurti?" | "Customer asks the price, and you reply hours later?" |
| 2.9–6.15s | Mock DM chat opens; customer typing → message pops in | "Orders. Packing. Calls…" | "Between orders, packing and calls," |
| 5.35–9.25s | Chat sits unanswered; "2 hours later…" chip | "Customer may move on." | "the customer may move on." |
| 9.25–12.08s | Composer shows "Typing a ready reply…" dots | "Keep the conversation moving." | "Keep the conversation moving with a ready reply." |
| 11.04–17.38s | Green READY REPLY bubble pops in, "✓ Delivered" | "Hi! This kurti is ₹899. Want the available sizes?" / "Answer + next step." | "Hi! This kurti is eight hundred ninety-nine rupees. Want the available sizes?" |
| 17.24–21.5s | Navy CTA end card, pulsing button | "FREE 5-REPLY SAMPLER" / "Want ready-to-use replies for your shop DMs?" / **DM SAMPLE →** / "5 free replies · English + Hinglish" | "Want five free replies for your shop DMs? Just DM sample." |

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

## How the sound was made (free, reproducible)

Voice: `edge-tts --voice en-IN-NeerjaExpressiveNeural --rate=+15%` per line → trim leading/trailing silence with ffmpeg → place each line at its timeline offset with `adelay` → `amix` → `loudnorm=I=-16:TP=-1.5:LRA=11` → AAC 160 kbps muxed into the H.264 MP4.

```
1  0.12s  Customer asks the price, and you reply hours later?
2  3.25s  Between orders, packing and calls,
3  6.30s  the customer may move on.
4  9.35s  Keep the conversation moving with a ready reply.
5 11.15s  Hi! This kurti is eight hundred ninety-nine rupees. Want the available sizes?
6 17.50s  Want five free replies for your shop DMs? Just DM sample.
```

## Still needed before anything goes public

1. Owner reviews the video with sound on a phone full-screen.
2. Optional: replace synthetic voiceover with owner's own voice (preferred for trust) or add Instagram-native licensed music at low volume.
3. Separate explicit owner approval for this exact Reel.
4. Publishing path decision: the live app's queue currently drafts image posts/listings, not Reels — this Reel would be uploaded manually by the owner or wired into the app pipeline.
5. Keep the ₹299 paid listing unpublished / not purchase-ready until UPI + PDF delivery exist (per mentor review).
6. Optional: revise the 30-reply product rule per mentor feedback ("confirm actual stock/policy before sending", change unconditional "Yes, COD is available" to confirm-first). Not done yet.
7. **Testing the built agent:** this prototype lives outside the app's `src/foundation/content/renderer.ts`; wiring scripted reel generation into the app's AI run/queue/Studio flow is the next step to test the agent itself end-to-end.

## Render commands

```bash
# 1. Render the silent picture from the HTML animation
node business/reels/render-reel.mjs business/reels/reel-1-slow-replies.html business/reels/reel-1-silent-tmp.mp4 24

# 2. Mux the voiceover track (trimmed line wavs) into the final MP4
ffmpeg -y -i business/reels/reel-1-silent-tmp.mp4 \
  -i line-1.wav -i line-2.wav -i line-3.wav -i line-4.wav -i line-5.wav -i line-6.wav \
  -filter_complex "[1:a]adelay=120:all=1[a1];[2:a]adelay=3250:all=1[a2];[3:a]adelay=6300:all=1[a3];[4:a]adelay=9350:all=1[a4];[5:a]adelay=11150:all=1[a5];[6:a]adelay=17500:all=1[a6];[a1][a2][a3][a4][a5][a6]amix=inputs=6:normalize=0:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 160k -shortest business/reels/reel-1-slow-replies.mp4
```
