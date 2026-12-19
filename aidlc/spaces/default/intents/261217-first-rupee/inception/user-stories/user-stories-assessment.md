# User Stories Need Assessment

## Decision

**Execute.**

## Rationale

This milestone delivers user-facing features for two distinct human personas (the Owner and the Buyer), with complex business logic (approval-boundary rules, spend caps, evidence-based change, publishing via Instagram Graph API, payment and delivery) and multiple workflows that cross the owner console and the public product page. User stories with Given/When/Then acceptance criteria and stable `USx.y` / `ACx.y.z` IDs are needed to bridge `requirements.md` to design, implementation and tests.

## Factors considered

- Project type: brownfield existing code (`ai-founder` repo) with a new first-rupee loop on the newer project-scoped u1–u9 stack (`business-overview.md`, `requirements.md`).
- User-facing scope: Owner web app surfaces (Queue, Dashboard, Research & Offer, Published & Metrics, Playbook, Settings) plus the public product page and buyer download/delivery path.
- Complexity signals: 9 functional requirement groups (FR1–FR9) with 30 sub-requirements, 7 NFRs, hard fences (owner approval only, ₹500 lifetime / ₹10 per day caps, no paid ads/services, no fabricated numbers), evidence requirements for the first rupee, 30-day verdict window, daily operating cycle.
- Multiple personas: Owner (single owner account; approver), Buyer (Hindi/Hinglish content creator or aspiring founder in India), and the AI founder (acts only on visible proposals approved by the owner).
- Cross-team coordination: not applicable (one stream-aligned team + advisory Director per `team-assessment.md` / `team-practices.md`).

## Key areas where stories add the most value

1. **Approval boundary and permissions** — every public item proposal, per-item approval bound to content version, permission modes (No Permission / Ask Every Time / Allow Once / Allow Automatically) for internal actions only, Ask Every Time cards, Request Draft control.
2. **The loop end-to-end (walking skeleton)** — research & offer acceptance, content creation and self-evaluation, edit/reject, publish approved content, measure reach/saves/clicks/sales.
3. **Payment, delivery and success evidence** — Razorpay checkout, on-page download link with expiry/download limits, delivery confirmation, stranger/loop owner confirmation, 30-day deadline, refunds/chargebacks, negative confirmation.
4. **Evidence-based change and playbook** — one suggestion slot, Accept/Skip, 30-day verdict state, bounded internal change, read-only playbook.
5. **Cost guardrails and daily cycle** — ₹10/day (IST midnight) and ₹500 lifetime caps, daily 09:00 IST scheduler, ≤3 new post proposals per rolling 7 days.
6. **Non-functional acceptance criteria** — security/privacy/retention, reliability/idempotency/reconciliation, measurable performance target, testability with stub seams, accessibility baseline.

## Alternative coverage if skipped

Not chosen. Requirements alone would leave the per-item approval and evidence flows untested at the user-scenario level; later stages (functional design, code generation) need story-level acceptance criteria.
