# Team Allocation — AI Entrepreneur

A **Bolt** is one build pass over a Unit of Work, ending in something that runs and is verified. A **mob** is the group that builds one Bolt: a driver writing the change and a reviewer reading it before it merges.

The scope is `mvp` and no team-formation stage ran, so every Bolt is planned for **aidlc-developer-agent** as the builder. That is the plan's default, not a ceiling: the two human builders work the same Bolts through branches and pull-request review, and the owner is the only approver of anything public.

## Allocation

| Bolt | Unit | Builder (mob) | Human review | Owner decision |
|---|---|---|---|---|
| 1 | U1 Foundation | aidlc-developer-agent | Both builders; security and tenancy focus | Approves the seeded-account and backup choices |
| 2 | U2 Runtime | aidlc-developer-agent | Both builders; money and provider focus | Approves the cap behaviour and the overage pause |
| 3 | U3 Brain | aidlc-developer-agent | Both builders; sourcing focus | Reviews the first strategy the Brain produces |
| 4 | U4 Content | aidlc-developer-agent | Both builders; hashing and versioning focus | Approves the first content item and the render style |
| 5 | U5 Instagram | aidlc-developer-agent | Both builders; reconciliation focus | Approves the first public post |
| 6 | U6 Commerce | aidlc-developer-agent | Both builders; money-path focus | Approves the first listing, its price and any refund |
| 7 | U7 Learning | aidlc-developer-agent | Both builders; evidence focus | Approves the first proposed change; decides any niche change |
| 8 | U8 Console | aidlc-developer-agent | Both builders; accessibility focus | Uses every screen and signs off on the wording |
| 9 | U9 Operations | aidlc-developer-agent | Both builders; deploy and backup focus | Approves the deploy and the launch checklist |

## Working rules

- **Branch and pull request.** Every change lands on a branch and merges to `main` after review, per the team's affirmed practice. There is no `develop`.
- **One owner account.** The second person is a builder and reviewer, never a second app user.
- **Serial execution.** One Bolt at a time. With one owner account and one money path, a second concurrent Bolt would make an overspend or an unapproved publish harder to attribute.
- **Review before merge.** The reviewer reads the diff against the contract that Bolt implements — C1 tenancy in Bolt 1, C5 money in Bolt 2, C9 approval in Bolts 4–6 — and does not merge on a green build alone.
- **Checkpoint.** Each Bolt ends at the verified checkpoint: `npm run ci` green, the Bolt's critical contract test passing, `npm run ops -- status` showing the records the demo created, the demo reproduced by the second builder, no open money exception or unexplained pause, and the owner having seen both. A red check or a missing record blocks the next Bolt.
- **Escalation.** A broken contract, a cap breach or a leaked secret stops the run and is reported to the owner before any further Bolt starts.

## Load and capacity

Two builders, one owner. Nine Bolts in graph order. The plan assumes one Bolt in flight at a time and a review before each merge; a Bolt that cannot be reviewed does not merge and does not unblock the next one. There is no separate QA, design or operations role in version one — those responsibilities sit with the two builders and the owner.
