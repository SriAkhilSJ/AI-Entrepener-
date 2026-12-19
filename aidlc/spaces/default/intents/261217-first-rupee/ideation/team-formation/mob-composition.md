# Mob Composition Plan

Upstream inputs: `scope-document.md`, `intent-backlog.md`, `feasibility-assessment.md`.

## Evidence classification

- **Verified findings:** team members and owner approval cadence from `team.md`, `intent-statement.md` Q6, and owner answers Q1–Q6 in `team-formation-questions.md`.
- **Estimates:** session cadence and time-boxes are recommendations, not measured.
- **Assumptions:** the owner and AI agent work asynchronously; ChatGPT Director participates through the connected workflow.
- **Recommendations:** the mob roles, rotation and solo/mob split are the agent's proposal.
- **Unknowns:** how often the owner joins live discussions beyond the two weekly approval batches.

## Team structure (owner Q1 A, Q5 B)

- **Stream-aligned team:** Owner (product decision-maker and approver) + OpenCode (AI implementer).
- **Advisory / enabling role:** ChatGPT as AI-DLC Director (reviews, routine decisions).
- No external partners, contractors, or AWS Professional Services (Q6 A).

## Mob roles

| Mob role | Who fills it | Responsibilities |
|---|---|---|
| Driver | OpenCode (AI coding agent) | Writes code, artifacts and tests; translates the agreed plan into files and commands; asks when direction is unclear |
| Primary Navigator | Owner (for product/approval decisions) | Sets intent, approves public items, supplies accounts/keys; decides anything requiring founder authority |
| Secondary Navigator / Facilitator | ChatGPT (AI-DLC Director) | Reviews artifacts and evidence, answers stage questions and gates on the owner's behalf, keeps the loop on track, escalates only genuine founder-level decisions |
| Researcher | OpenCode + ChatGPT | Gathers cited sources, checks Meta/Razorpay/DPDP facts, flags unknowns |

## Rotation and session cadence (recommendation)

- **Not a classic co-located rotation:** there are effectively two human-role seats (owner, Director) and one AI driver. The rotation that matters is between *thinking* and *doing*: OpenCode drives implementation; ChatGPT Director reviews at every stage gate; the owner joins for the two weekly batch approval rounds (~3 posts a week) and any founder-level escalation.
- Gate reviews are time-boxed per stage; approvals are batched where possible to respect the owner's two-batches-a-week capacity (`intent-statement.md` Q6).
- Keep a parking-lot list of deferred items in the playbook; park tangential ideas rather than expanding scope.

## When to mob vs solo vs pair

| Work | Mode | Why |
|---|---|---|
| Product decisions, approval gates, scope changes | Mob (owner + Director + driver) via the workflow | Multiple perspectives; owner authority preserved |
| Instagram/Meta API spike, Razorpay integration | Pair (OpenCode + Director review) | Unfamiliar area, needs review and documented findings |
| Content research, drafting artifacts | Solo (OpenCode) then Director review | Focused deep work; review catches gaps |
| Code implementation & tests | Solo (OpenCode) | Well-understood stack; existing test suite |
| Public item approval | Owner only (through the approval queue) | Non-negotiable fence: nothing public without owner approval |

## Capacity allocation (recommendation)

- **Owner:** two batch approvals a week (~3 posts a week) plus escalations; owner is the only approver of public items.
- **OpenCode:** continuous build/test/artifact work, batching review-ready output.
- **ChatGPT Director:** every stage question and gate; records decisions through the connected workflow.

## Escalation path

1. OpenCode raises a blocker to the Director (ChatGPT) through the workflow.
2. The Director decides within the owner's established intent and evidence; if a decision genuinely requires founder authority (spending beyond caps, changing the niche/offer, anything public or legal), escalate to the owner.
3. Owner decides; decision recorded in the playbook with its evidence.

## Onboarding checklist (first session)

- [ ] Owner confirms the accounts/keys checklist (Instagram professional + Meta app, model API, Razorpay) — none exist yet.
- [ ] OpenCode spike on Instagram Login publishing route and `content_publishing_limit`.
- [ ] Agree the two weekly approval batch slots.
- [ ] Confirm the working agreements: nothing public without approval; ₹500 lifetime / ₹10 per day model caps; no paid ads; no paid services; no fabricated numbers or revenue.
