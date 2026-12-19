# RAID Log (Risks, Assumptions, Issues, Dependencies)

Upstream inputs: `intent-statement.md`, `competitive-analysis.md`, `market-trends.md`, `build-vs-buy.md`, `constraint-register.md`.

## Evidence classification

- **Verified findings:** items referenced to `constraint-register.md`, `market-trends.md` or `intent-statement.md`.
- **Estimates:** severity/likelihood ratings are the agent's qualitative judgement, not measured data.
- **Assumptions:** marked as Assumption below.
- **Recommendations:** mitigations and owners are the agent's suggestion for the owner to confirm.
- **Unknowns:** listed at the bottom.

## Risks

| ID | Risk | Likelihood | Impact | Mitigation (recommendation) | Source |
|---|---|---|---|---|---|
| R-01 | Live accounts/keys for Instagram/Meta, model provider and payment do not exist yet, delaying the live path | High | High | Obtain the accounts and keys before go-live; build and test against stubs; track as a dependency | `intent-statement.md` Q9; `feasibility-questions.md` Q7 A |
| R-02 | Meta API limits or app-review friction block publishing | Medium | High | Use the owner's own professional account with Instagram Login route; check `content_publishing_limit`; handle container expiry and PPA | `market-trends.md` (Meta docs; Preflight.social) |
| R-03 | Model API spend exceeds ₹10/day or ₹500 lifetime caps | Medium | Medium | Meter every call; enforce hard caps and stop gracefully; prefer cheap models for drafts | `intent-statement.md` (desc) |
| R-04 | India DPDP compliance gaps (notice, security safeguards, retention, breach handling) | Low now; Medium from 13 May 2027 | Medium | Minimal data, purpose notice, access control/logs, backups, erasure plan; review before 13 May 2027 | `market-trends.md` (PIB/MeitY/DPDP summaries) |
| R-05 | Razorpay onboarding/KYC delay or 2% + GST fee reduces margin on a low-priced product | Medium | Medium | Start onboarding early; price within observed ₹99–₹149 band; record fee in measurement | `market-trends.md` (Razorpay pricing); `competitive-analysis.md` |
| R-06 | Buyer trust barrier; no stranger buys in the 30-day window | Medium | High | Publish proof/evidence trail; one evidence-based change at a time; pivot on failure as intent requires | `intent-statement.md` (Q4, Q12, Q13); `competitive-analysis.md` |
| R-07 | Scope creep to multi-user or other platforms violates the one-owner boundary | Low | Medium | Enforce product boundaries (one owner, Instagram only, no DM automation, no paid ads) | `intent-statement.md` Q8 |
| R-08 | Existing repo tests or build break while adding the loop | Low | Medium | Follow team testing posture (test-after on important paths, existing suite stays green, stub external clients) | `team.md` Testing Posture; `package.json` scripts |

## Assumptions

| ID | Assumption | Basis | To confirm |
|---|---|---|---|
| A-01 | Owner can create an Instagram professional account and the required Meta app | Owner said no account exists yet and will create one for this work | Before go-live |
| A-02 | Owner can obtain a model-provider API key and a Razorpay merchant account | Owner Q9 answer C: none yet, needs the list | Before go-live |
| A-03 | Model API usage can stay within ₹500 lifetime and ₹10/day caps | Budget fence from intent | Validate during build with stubbed cost meter |
| A-04 | Free-tier hosting (Vercel preferred, Render acceptable) is sufficient for the 30-day loop | Team deployment rules | Validate at deployment time |
| A-05 | Buyers will pay via Razorpay payment links/checkout for a ₹99–₹149 Hinglish digital product | Observed listed prices in `competitive-analysis.md` (not tested) | First milestone itself tests this |
| A-06 | Owner's two batch approvals a week are enough for about three posts a week | `intent-statement.md` Q6 | Track in the approval queue |

## Issues

| ID | Issue | Status | Notes |
|---|---|---|---|
| I-01 | Meta publishing documentation states both 100 and 50 posts per rolling 24 hours | Open | Read live value from `content_publishing_limit` before building the publisher |
| I-02 | No live accounts or keys exist today | Open | Blocks go-live only; build can proceed with stubs |
| I-03 | Market size for the Hinglish PDF niche and conversion rates are unknown | Open | Not needed to start; treat as unknown in research |

## Dependencies

| ID | Dependency | On | Needed for | Status |
|---|---|---|---|---|
| D-01 | Instagram professional account + Meta app with content publishing permission | Owner | Live publishing | Not available |
| D-02 | Model-provider API key with spending caps | Owner | Content creation | Not available |
| D-03 | Razorpay merchant account and payment link/checkout | Owner | Receiving the first rupee | Not available |
| D-04 | Free hosting account (Vercel preferred or Render) | Owner/team | Running the loop online | Not confirmed |
| D-05 | Meta Graph API availability/version at build time | Meta | Publishing | External |
| D-06 | DPDP Rules 2025 compliance timeline (main obligations 13 May 2027) | Government of India | Privacy design | Known date |

## Unknowns

- Exact Meta app-review steps at build time and whether Standard access suffices for the owner's own posting flow.
- Live daily publishing limit for the owner's account.
- Actual model cost and content quality per post within the caps.
- DPDP compliance obligations for a one-owner tool before and after 13 May 2027.
- Razorpay onboarding duration for the owner.
