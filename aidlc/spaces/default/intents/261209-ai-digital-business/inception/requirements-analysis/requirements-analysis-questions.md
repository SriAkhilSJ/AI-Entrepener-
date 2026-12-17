# Requirements Analysis — Questions (re-derived from the confirmed scope)

## Sources

- [scope] `ideation/scope-definition/scope-document.md` — full PRD, multi-project, business model at creation.
- [backlog] `ideation/scope-definition/intent-backlog.md` — B1–B37.
- [prd] Pasted "AI Entrepreneur" PRD, §1–§20.
- [codekb] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/`.
- [practices] `inception/practices-discovery/team-practices.md` — two builders, one owner account.

## Q1. [Product owner] What is in version one?

- A. The full AI Entrepreneur platform: multi-project, ten agents, DM automation, content studio, financial intelligence
- B. One project only
- C. A content tool only
- X. Other (please specify)

[Answer]: A. The full platform. The owner confirmed "Full PRD now" and "we are building an AI focused on handling business or earning money."

## Q2. [Product owner] Who chooses what a project sells?

- A. The owner, at project creation: Affiliate, Digital product, Content creation, or Both
- B. Always affiliate
- C. The AI decides silently
- X. Other (please specify)

[Answer]: A. The owner chooses at first project creation; the default recommendation is Both, affiliate first.

## Q3. [Product owner] Who owns the niche?

- A. The owner; the AI may propose, but a change needs the owner's approval
- B. The AI may switch it on failure
- C. The niche never changes
- X. Other (please specify)

[Answer]: A. The niche is set at creation and changes only on the owner's approval. On failure the AI changes offer, format or angle — not the niche.

## Q4. [Product owner] What may be spent?

- A. ₹500 lifetime across the portfolio; ₹10/day per project
- B. ₹500 per project
- C. No cap
- X. Other (please specify)

[Answer]: A. One portfolio lifetime cap of ₹500; ₹10/day per project; the daily cap resets at 00:00 IST. At ₹500 the machine stops.

## Q5. [Product owner] Where is the approval boundary?

- A. One cross-project Approvals surface; nothing posts, replies, lists, prices or agrees without a decision
- B. Each project approves separately
- C. The AI posts without approval
- X. Other (please specify)

[Answer]: A. One cross-project Approvals surface; the portfolio shows the count; an item shows caption, disclosure, price and link before the decision.

## Q6. [Release engineer] How do two builders work?

- A. A branch per change, pull-request review, merge to `main`; one owner account
- B. Both push to `main`
- C. Separate repositories
- X. Other (please specify)

[Answer]: A. Two builders; one owner account; a branch per change with a pull-request review before merging to `main`.

## Q7. [Product owner] Which providers are in version one?

- A. Gemini API via Google AI Pro ($10/month credit, $5 deposit), Gemini Omni Flash for video, Canva Pro for design, DuckDuckGo for search
- B. Paid video API and paid research API
- C. No external providers
- X. Other (please specify)

[Answer]: A. Gemini API on the AI Pro credit; Gemini Omni Flash for video; Canva Pro for templates; DuckDuckGo for research. No new recurring fee.

## Consolidated Summary Confirmation

- **Scope:** the full platform — multi-project, ten agents, 12-stage workflow, Instagram + DM, content studio, financial intelligence, autonomy.
- **Business model:** chosen by the owner at project creation (Affiliate / Digital product / Content creation / Both).
- **Niche:** the owner's; the AI may propose, never switch silently.
- **Spend:** ₹500 lifetime across the portfolio; ₹10/day per project; the lifetime cap is the only hard stop.
- **Approval:** one cross-project Approvals surface; nothing public without a decision.
- **Builders:** two people; one owner account; branch + pull-request review.
- **Providers:** SearXNG (primary search) with DuckDuckGo Instant Answers supplementary; Gemini API (paid tier, $5 prepay counted in the ₹500) with `gemini-omni-1.2-flash`; Canva Pro conditional on OAuth/entitlement/export testing, local rendering guaranteed.
- **Clicks:** native media insights, Story link clicks and our own `/go` redirect clicks are kept separate; no universal per-post click metric.
- **Requirements:** 12 functional groups (projects/tenancy, Brain, agents, market, content, Instagram, monetization, finance, learning/autonomy, interface/approvals, security, operations) and 8 NFRs.

- Looks correct
- Request changes

[Answer]: Looks correct
