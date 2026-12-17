# Feasibility Assessment

**Upstream input:** `intent-capture/intent-statement.md` — a software product that runs digital marketing in one niche and makes money for its single user, with the owner approving each publication.

## Verdict

**Viable as a one-user build; not viable as a multi-user product on this budget.** The software itself is ordinary web work. What makes it hard is the part nobody can shortcut: Instagram, an AI that produces sellable things, and a payment path. All three are achievable for one user, and all three multiply badly once there are customers.

## Technical Viability

| Question | Finding | Why |
|---|---|---|
| Can it run digital marketing on Instagram? | Yes, with a platform constraint | Organic posting on a single account is feasible; automated posting has rate limits and rules the design must respect. |
| Can the AI decide what to make and sell? | Yes, as a judgement the software makes | The AI is the founder: it picks the niche's angle, the product, and the posts. Quality is the risk, not possibility. |
| Can it sell? | Yes, but the mechanism is undecided | Digital products, a service, or an affiliate route all work technically; which one is still open, and it changes the build. |
| Does anything need to be integrated? | No legacy system | There is no existing system to connect to. The account is created for this. |
| Can this serve other users? | Not on this budget | Multi-user means signups, billing, and an Instagram connection per customer. That is version two, not version one. |
| Can it be built by a non-technical owner? | Only with an AI doing the building | The owner builds by prompting; the software must be assembled by the assistant, not by hand. |

## Commercial Viability

- The value is proven only by revenue: the software has to earn money in a niche, not just produce content.
- What it sells is still undecided, and that single choice decides whether the build is a day or a month of work.
- ₹100–500 total, spent once, means free or near-free tooling throughout; anything with a monthly fee is out.
- The niche — creators and aspiring founders — is the most saturated audience on Instagram, so the software's output has to be visibly useful, not motivational.

## Key Risks (ranked)

1. **Nothing sells unless the software picks something worth buying.** The undefined sale is the biggest risk in the whole build.
2. **The owner cannot debug what the AI builds.** If the software breaks, recovery depends on the assistant, so simplicity is a requirement, not a preference.
3. **Instagram limits and platform rules** can throttle posting and automated replies; the design must assume it can lose automation at any time.
4. **Quality drift.** An AI that decides what to post, unsupervised, will eventually post something wrong; the owner's approval is the only brake.
5. **Small budget, no ads.** Reach must come from content alone, starting from zero.

## Recommendation

Proceed as a one-user build, and settle *what it sells* before the first line of software is designed. Everything else in the build depends on that answer.

## Constraint Summary

See `constraint-register.md`; risks are tracked in `raid-log.md`.

## Assumptions & Open Questions

None beyond the open question carried from the intent statement: what the software sells.
