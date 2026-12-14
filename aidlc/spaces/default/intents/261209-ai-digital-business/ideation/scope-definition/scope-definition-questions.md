# Scope Definition — Questions (re-run)

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [owner] Correction recorded on 2026-12-12: *"Not stopping. Improving. Affiliate market — not added."*
- [owner] Correction recorded on 2026-12-12: the niche is *"said by users himself (if it's a new channel), or it analyzes its Insta channel and decides."*
- [memory:M1] NEVER let the AI post, reply, list or sell anything without an approval.
- [memory:M2] NEVER add paid services, paid hosting or recurring fees to version one.

> The owner was asked these five and did not reply in words. Each answer below is the option that matches the owner's own statements recorded above; the owner may change any of them at the gate.

## Q1. [Autonomy] How much may the AI do without your tap?

- A. Everything still needs a tap — it drafts, you approve, it posts (today's behaviour)
- B. You give standing permission per kind — replies to comments post themselves; new posts, prices and offers still need a tap
- C. It runs one experiment at a time inside the budget on its own — posts, formats, times — and reports what it changed and why
- X. Other (please specify)

[Answer]: C. It runs one experiment at a time inside the budget, on its own, and reports what it changed and why. The owner's words: *"an AI which independently makes money and improves itself"*, and *"not stopping, improving"*.

## Q2. [Revenue] What earns the first rupee?

- A. Affiliate links — no product to make, no delivery, no refunds
- B. Your own product — the file, the checkout, the delivery
- C. Both, affiliate first
- X. Other (please specify)

[Answer]: The owner chooses the model at first project creation — Affiliate, Digital product, Content creation, or Both. Default recommendation: Both, affiliate first. The owner's words: *"Let the user decide when he is adding niche for the first time. Affiliate, digital, content creation, or both."*

## Q3. [Niche] How is the niche decided?

- A. You type it
- B. The AI reads your Instagram channel and proposes the niche from what already works there
- C. The AI proposes three niches from the market, with a buyer, an offer and a source each, and you pick
- X. Other (please specify)

[Answer]: B with a fallback to C. The owner's words: *"said by users himself (if it's a new channel), or it analyzes its Insta channel and decides."* Their channel has 0 posts, so today the fallback applies: three candidates, each with a buyer, an offer and a source. **The niche is the owner's choice**: it is set at creation (typed, or picked from the AI's three) and changes only when the owner approves a change. The AI may propose a different niche with evidence; it never switches silently.

## Q4. [Failure] It has had four weeks with no sale. What should it do?

- A. Change one thing (niche, offer, format or angle), record why, and keep going — asking you only after three failed changes
- B. Ask you immediately, every time
- C. Change things freely and never ask, until the ₹500 is gone
- X. Other (please specify)

[Answer]: A. Change one thing — **offer, format or angle, not the niche**. The niche is the owner's (Q3); a niche change is proposed with evidence and applied only on the owner's approval. Record why, keep going; ask the owner after three failed changes. The owner's words: *"not stopping, improving."*

## Q5. [Budget] What may it spend on the model while it is trying?

- A. The ₹500 lifetime cap stands, with a daily cap of ₹10 (about 20,000 tokens a day)
- B. ₹500 lifetime, daily cap ₹5
- C. A monthly cap instead, and keep going as long as it is under it
- X. Other (please specify)

[Answer]: A. ₹500 lifetime, ₹10 a day. One real run measured 5,212 tokens, so a ₹5 cap would stop it mid-run.

## Assumptions & Open Questions

- The approval rule (M1) is not being questioned here: nothing reaches a customer without an owner decision. Q1 asks **which kinds** of action may be pre-approved.
- Affiliate needs no product, so it can earn before anything is manufactured.
- The stop-loss as built pauses and asks; the owner has said it must pivot instead. Q4 records how.
- The owner's channel is empty today, so Q3's channel-reading mode cannot produce evidence until about ten posts exist.

## Q6. [Scope] What is this first version actually building?

The pasted "AI Entrepreneur" PRD describes a multi-project platform with ten agents, DM automation and a content studio. This is not the same product as the one-project operator we have built. The audit recommends staging it. Which is the scope?

- A. Staged destination — prove one project earns end-to-end first (affiliate + own product + content + approval), add the project/tenancy seam, then phase in the ten agents, DM automation and full content studio after the first rupee
- B. Full PRD now — build the multi-project platform, all ten agents, DM automation, content studio and financial intelligence before earning
- C. One project only — keep the current single-project app and drop the multi-project PRD
- X. Other (please specify)

[Answer]: B. Full PRD now — because we are building an AI focused on handling business or earning money.

## Q7. [Budget] The full PRD needs services the ₹100–500 / no-recurring rule forbids. Which rule changes?

The PRD suggests Redis, S3-style storage, a second backend service and paid video generation. Your project rules say no paid services and no recurring fees, with ₹100–500 one-time. Both cannot be true. This decides how the build is shaped.

- A. Keep the rule; build the full PRD's features on free substitutes (Postgres queue instead of Redis, Canva/local rendering instead of paid video APIs, free storage). Slower and more limited, no new bill.
- B. Relax the rule for a named monthly tooling budget (tell me the number), so the PRD's stack and APIs can be used.
- C. Allow one-time purchases only (for example a video API credit pack), keep no monthly fees.
- X. Other (please specify)

[Answer]: Request changes resolved — the owner supplies Google AI Pro (which includes $10/month Gemini API credits, claimable in AI Studio after a one-time $5 Prepay deposit) and Canva Pro. Video uses Gemini Omni Flash; Veo 3.1 on the Gemini API was shut down on 2026-10-22 and now lives on Vertex AI. GitHub Education adds no video API. No new recurring fee beyond plans the owner already pays.

## Requested Changes Feedback

- [Answer]: Use Google AI Pro / Gemini API and video models; GitHub Education for video APIs.

## Requested Changes Feedback

- [Answer]: Let the user decide when he is adding niche for the first time — Affiliate, digital, content creation, or both.

## Consolidated Summary Confirmation

- **Target:** the full "AI Entrepreneur" PRD now — a multi-project platform, each project its own business with its own brain, Instagram, memory and money. *Your words: "we are building an AI which is focused to handle business or earning money."* The platform is the deliverable; the first working slice still runs the whole loop and may earn as soon as it is connected.
- **Autonomy:** it runs one experiment at a time inside the budget, alone, and reports what it changed and why. Nothing reaches a customer without your approval; what changes is *which* actions may be pre-approved.
- **Business model:** you choose it at first project creation — **Affiliate**, **Digital product**, **Content creation**, or **Both**. Default recommendation: Both, affiliate first.
- **Niche:** set at project creation — you type it, or pick from three the AI proposes. It changes only when you approve a change; the AI may propose but never switches silently.
- **When it fails:** it changes one thing — offer, format or angle, not the niche — records why, and keeps going. It asks you after three failed changes. The only hard stop is the ₹500.
- **Spend:** ₹500 lifetime, ₹10 a day.
- **Model and video:** Gemini API on your Google AI Pro plan — $10/month of API credits, one-time $5 Prepay deposit; **Gemini Omni Flash** for video (Veo 3.1 on the Gemini API was shut down 2026-10-22; it now runs on Vertex AI). Canva Pro for design and template video. DuckDuckGo for research.
- **Budget rule:** kept. ₹100–500 one-time covers the $5 deposit; no new recurring fees beyond the Google AI Pro and Canva Pro plans you already pay. GitHub Education supplies no video API.

- Looks correct
- Request changes

[Answer]: Looks correct
