# User Stories — Story Plan & Questions

## Sources

- [desc] Initial description: "AI Founder earns its first real rupee from one Instagram business loop. The owner gives the niche; the system reads the owner's Instagram account and learns from it. If the account is new or blank, the system proposes a niche with buyer, offer and source, and the owner picks. Then it runs the loop like a founder inside the Instagram domain: research demand, competitors and gaps with real sources; choose an offer and price; create and self-evaluate real content such as captions, images, carousels and reels with motion and audio; queue it for owner approval; publish; measure reach, saves, clicks and sales; propose one evidence-based change; pivot on failure instead of stopping; keep a playbook of what was learned and record every decision with its evidence. Keep the existing fences: nothing public without owner approval, Rs 500 lifetime and Rs 10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue. Success is not a passing test or a rendered MP4. One stranger pays real money and receives the product."
- [scope] Workflow-selected scope: `feature`.

## Story plan (draft for owner confirmation)

- **Persona development approach (proposed):** two human personas — the Owner (single owner account; final approver of every public item) and the Buyer (Hindi/Hinglish content creator or aspiring founder in India who pays and receives the PDF/template) — with the AI founder as the system actor inside the owner's stories (proposes everything with reasoning, acts only on owner approval).
- **Story format:** standard "As a [persona], I want [goal], so that [benefit]"; stable story IDs `US{group}.{seq}`; acceptance criteria in Given/When/Then with `AC{group}.{seq}.{criterion-seq}` IDs (happy path plus at least one error/edge case); INVEST compliance notes; MoSCoW priority; dependencies and relationships.
- **Story prioritization:** MoSCoW (Must Have / Should Have / Could Have / Won't Have) based on `requirements.md`; MVP boundary decided later in Delivery Planning.
- **Breakdown approach options:** by workflow epic following the first-rupee loop, by persona, or by requirement group (FR1–FR9).
- **Traceability:** every FR and NFR from `requirements.md` maps to covering stories in `traceability.json`.

## Q1. [Product owner] Which personas should the stories serve?

- A. Two human personas — Owner (single owner account, the only approver) and Buyer (Hindi/Hinglish content creator or aspiring founder in India) — with the AI founder/system as an actor inside the owner's stories
- B. Owner only (the buyer is covered inside the owner's selling stories)
- C. Three personas: Owner, Buyer, and the AI founder as its own persona
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Two human personas — Owner (single owner account, the only approver) and Buyer (Hindi/Hinglish content creator or aspiring founder in India) — with the AI founder/system as an actor inside the owner's stories (2026-12-18T06:15:00Z)

## Q2. [Product owner] What breakdown approach should organise the stories?

- A. By workflow epic following the first-rupee loop: onboarding/setup, research & offer, content & self-evaluation, approval queue & permissions, publishing & measurement, payment & delivery, evidence-based change & playbook, cost guardrails, daily cycle
- B. By persona (Owner stories, Buyer stories)
- C. By requirement group (FR1–FR9)
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. By workflow epic following the first-rupee loop: onboarding/setup, research & offer, content & self-evaluation, approval queue & permissions, publishing & measurement, payment & delivery, evidence-based change & playbook, cost guardrails, daily cycle (2026-12-18T06:15:00Z)

## Q3. [Product owner] What story granularity and volume do you want at Standard depth?

- A. Medium vertical slices: roughly 25–35 stories, each small enough to build and test in a few days, each with Given/When/Then acceptance criteria (happy path plus error/edge) and MoSCoW priority
- B. Fewer, larger epic stories (~10–15) with grouped acceptance criteria
- C. More, finer stories (~40–60) split by workflow step
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Medium vertical slices: roughly 25–35 stories, each small enough to build and test in a few days, each with Given/When/Then acceptance criteria (happy path plus error/edge) and MoSCoW priority (2026-12-18T06:15:00Z)

## Q4. [Product owner] What rule should the MoSCoW priorities follow for this first milestone?

- A. Must Have = every requirement needed for the walking skeleton and first-rupee evidence (approval boundary, publish, payment/delivery, evidence, caps); Should Have = full loop depth (research/offer breadth, content depth); Could Have = later nice-to-haves already out of scope; Won't Have = locked out-of-scope items
- B. All in-scope stories are Must Have
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Must Have = every requirement needed for the walking skeleton and first-rupee evidence (approval boundary, publish, payment/delivery, evidence, caps); Should Have = full loop depth (research/offer breadth, content depth); Could Have = later nice-to-haves already out of scope; Won't Have = locked out-of-scope items (2026-12-18T06:15:00Z)

## Consolidated Summary Confirmation

- Personas (Q1): owner chose A — two human personas: Owner (single owner account, the only approver) and Buyer (Hindi/Hinglish content creator or aspiring founder in India), with the AI founder/system as an actor inside the owner's stories.
- Breakdown approach (Q2): owner chose A — by workflow epic following the first-rupee loop: onboarding/setup, research & offer, content & self-evaluation, approval queue & permissions, publishing & measurement, payment & delivery, evidence-based change & playbook, cost guardrails, daily cycle.
- Granularity and volume (Q3): owner chose A — medium vertical slices: roughly 25–35 stories, each with Given/When/Then acceptance criteria (happy path plus error/edge) and MoSCoW priority.
- MoSCoW priority rule (Q4): owner chose A — Must Have = walking skeleton and first-rupee evidence (approval boundary, publish, payment/delivery, evidence, caps); Should Have = full loop depth (research/offer breadth, content depth); Could Have = later nice-to-haves already out of scope; Won't Have = locked out-of-scope items.

- Looks correct
- Request changes

[Answer]: Looks correct
