# External Dependency Map — 261217-first-rupee

## Sources

- [requirements] `inception/requirements-analysis/requirements.md` (FR1.4, FR1.5, FR5.3, FR8.1, FR8.2, FR9.1)
- [practices] `inception/practices-discovery/team-practices.md` (deployment, rollback, smoke checks)
- [bolt-plan] `inception/delivery-planning/bolt-plan.md`
- [risk] `inception/delivery-planning/risk-and-sequencing-rationale.md`

## Gated items

| Gated item | Owner | Duration (estimate) | Blocks which Bolt(s) | Fallback if it slips |
|---|---|---|---|---|
| Create Instagram professional (Creator/Business) account in the Instagram app | Owner | days | B4 (U5 connection) | Setup gate stays incomplete; Queue hides proposals; no live publish; drafting stubbed |
| Create Meta app with Instagram Login + content publishing permission | Owner | days | B4 (U5 publish) | Setup gate stays incomplete; publish blocked; no app-store build in v1 |
| Obtain model-provider API key | Owner | days | B2 (research/drafting), B3 (research/content) | Setup gate stays incomplete; drafting blocked; caps still enforced |
| Create Razorpay merchant account + keys | Owner | days | B5 (checkout/payment) | Setup gate stays incomplete; checkout/payment blocked; no live sales |
| Accept the proposed offer on Research & Offer | Owner | minutes | B3 (content drafting) | Content proposals not queued until offer accepted |
| Save permission mode and caps in Settings | Owner | minutes | B2 (internal actions), B3 (drafting) | No permission mode selected → AI does nothing until owner starts it |
| GitHub Actions backup workflows (daily encrypted backup, missed-backup watch, weekly restore drill) | Owner/CI | already configured | B7 (operations readiness) | Existing scheduled workflows run on push; restore drill weekly; no code blocker |
| Free uptime monitor hitting `/api/health` every 10 minutes | Owner | days | B7 (operations readiness) | External free ping can be added later; Render free service still sleeps when idle; not a code blocker |
| Render free web service + dashboard deploy config | Owner | already configured | all Bolts (deploy) | Rollback by redeploying the previous successful Render build from the dashboard |
| Vercel Hobby preview environment | Owner | already configured | all Bolts (previews) | Previews optional; production remains Render free |
| External scheduler invocation of `/api/daily-cycle/tick` at 09:00 IST | Owner/CI | days | B7 (daily run) | Dedicated scheduler credential required; route returns 401 without it; no separate worker/paid service |

## Fully AI-contained items (no external gate)

- Domain design, units, contracts, refined mockups, requirements, stories, traceability and verification artifacts.
- Tests use stubbed external seams (Instagram, Razorpay, model provider, scheduler) and PGlite fixtures; no live external calls in tests.
- CI gate `npm run ci` runs typecheck, lint, no-live guard, coverage, build, console budget, e2e and console timing locally/CI.

## Notes

- All gated items are owner-executed setup steps or free infrastructure; there are no external team hand-offs beyond the owner.
- Setup-gated live actions (publish, checkout/payment) remain blocked until steps 1–4 are complete and permissions/caps are saved and the offer is accepted.
- No paid ads, paid services, recurring fees, paid hosting or app-store build are introduced in version one.