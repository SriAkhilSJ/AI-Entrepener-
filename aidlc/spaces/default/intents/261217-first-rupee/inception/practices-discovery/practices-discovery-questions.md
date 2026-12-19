# Practices Discovery — Interview Questions

## Sources

- [desc] Initial description: "AI Founder earns its first real rupee from one Instagram business loop. The owner gives the niche; the system reads the owner's Instagram account and learns from it. If the account is new or blank, the system proposes a niche with buyer, offer and source, and the owner picks. Then it runs the loop like a founder inside the Instagram domain: research demand, competitors and gaps with real sources; choose an offer and price; create and self-evaluate real content such as captions, images, carousels and reels with motion and audio; queue it for owner approval; publish; measure reach, saves, clicks and sales; propose one evidence-based change; pivot on failure instead of stopping; keep a playbook of what was learned and record every decision with its evidence. Keep the existing fences: nothing public without owner approval, Rs 500 lifetime and Rs 10/day model caps, no paid ads, no paid services, no fabricated numbers or revenue. Success is not a passing test or a rendered MP4. One stranger pays real money and receives the product."
- [scope] Workflow-selected scope: `feature`.

## Q1. [Owner] How should work merge into main? (Way of Working)

The baseline says: a branch per change, merged into `main` when it works, with a pull-request review. The repo also has merged unit branches left over. Should we keep that?

- A. Branch per change with pull-request review, then merge into main (squash or regular merge as the PR allows)
- B. Branch per change with PR review, always squash-merge into main
- C. Commit directly to main without a PR
- D. Not yet defined
- X. Other (please specify)

[Answer]: A. Branch per change with pull-request review, then merge into main (squash or regular merge as the PR allows) (2026-12-18T04:56:45Z)

## Q2. [Owner] Build a thin end-to-end slice first? A walking skeleton is a minimal version that runs the whole way through, built first to prove the pieces connect before the real features go in.

- A. Yes — build the thin end-to-end slice first (connect -> draft -> approve -> publish one post -> record), then add features
- B. No — build stage by stage and integrate at the end
- C. Not yet defined
- X. Other (please specify)

[Answer]: A. Yes — build the thin end-to-end slice first (connect -> draft -> approve -> publish one post -> record), then add features (2026-12-18T04:56:45Z)

## Q3. [Owner] What testing approach should we keep? (Testing Posture)

- A. Test-after: implement each part, then write and run tests for the important paths (approval boundary, publish step, money path); keep the 80% coverage floor, no live external calls in tests, existing tests stay green
- B. Test-after, same paths, but a lower coverage floor
- C. Test-first (TDD/BDD)
- D. Not yet defined
- X. Other (please specify)

[Answer]: A. Test-after: implement each part, then write and run tests for the important paths (approval boundary, publish step, money path); keep the 80% coverage floor, no live external calls in tests, existing tests stay green (2026-12-18T04:56:45Z)

## Q4. [Owner] Where and how should version one deploy? (Deployment)

The baseline says Vercel preferred with Render acceptable, while the code and docs currently pin Render as the v1 production host with Vercel Hobby for previews. Which should the team rules say?

- A. Render free web service as production (current code/docs), Vercel Hobby only for previews; deploy on merge to main; no staging; dashboard redeploy rollback; smoke checks and keep-alive ping
- B. Vercel preferred as originally stated, Render acceptable
- C. No deployment in version one — run locally only
- D. Not yet defined
- X. Other (please specify)

[Answer]: A. Render free web service as production (current code/docs), Vercel Hobby only for previews; deploy on merge to main; no staging; dashboard redeploy rollback; smoke checks and keep-alive ping (2026-12-18T04:56:45Z)

## Q5. [Owner] What code style rules should apply? (Code Style)

- A. Repo tool defaults: the ESLint config (including no-console and react/no-danger), strict TypeScript flags, no custom formatter; readability for a non-technical owner matters more than idiom
- B. Team-specific style rules — I will describe them
- C. No style rules at all
- D. Not yet defined
- X. Other (please specify)

[Answer]: A. Repo tool defaults: the ESLint config (including no-console and react/no-danger), strict TypeScript flags, no custom formatter; readability for a non-technical owner matters more than idiom (2026-12-18T04:56:45Z)

## Q6. [Owner] Should these new hard constraints be promoted to project rules? (select all that apply)

- A. ALWAYS keep model spend within the Rs 10/day and Rs 500 lifetime caps
- B. NEVER run paid ads
- C. NEVER fabricate numbers or revenue
- D. None — do not add these
- X. Other (please specify)

[Answer]: A, B, C (2026-12-18T04:56:45Z)

## Consolidated Summary Confirmation

- Way of Working (Q1): owner chose A — a branch per change with pull-request review, then merge into `main` (squash or regular merge as the PR allows); integration branch `main`.
- Walking Skeleton (Q2): owner chose A — build the thin end-to-end slice first (connect → draft → approve → publish one post → record), then add features.
- Testing Posture (Q3): owner chose A — test-after for the important paths (approval boundary, publish step, money path); keep the 80% coverage floor, no live external calls in tests, existing tests stay green; Methodology `test-after` with an explicit Ordering sentence.
- Deployment (Q4): owner chose A — Render free web service as production (Vercel Hobby only for previews); deploy on merge to main; no staging; dashboard redeploy rollback; smoke checks and keep-alive ping.
- Code Style (Q5): owner chose A — repo tool defaults: ESLint config (including no-console and react/no-danger), strict TypeScript flags, no custom formatter; readability for a non-technical owner matters more than idiom.
- New hard constraints (Q6): owner chose A, B, C — ALWAYS keep model spend within the ₹10/day and ₹500 lifetime caps; NEVER run paid ads; NEVER fabricate numbers or revenue. These are promoted to project rules; existing project.md rules stay unchanged.

- Looks correct
- Request changes

[Answer]: Looks correct
