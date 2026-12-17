# Functional Design — u1-foundation — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.

## Q1. [Product owner] When you approve something, how is its time set?

- A. A time picker, prefilled with the next good slot — I can change it
- B. Always the next slot, no choice
- C. The AI proposes a time and I accept or change it
- D. Not sure — pick the least effort
- X. Other (please specify)

[Answer]: A — a picker I can change. The owner's note: Instagram reach depends on when a post goes out, so the prefill should be the AI's suggested slot from the account's own click history, not a fixed hour.

## Q2. [Product owner] What happens to the queue if you stay away for days?

- A. Cap it: at most 10 waiting items; older drafts expire after 2 days
- B. No cap; everything waits until I return
- C. The AI stops drafting after 2 days of no approval
- D. Not sure — pick the safest
- X. Other (please specify)

[Answer]: A. Cap at 10 waiting; drafts older than 2 days expire.

## Consolidated Summary Confirmation

- **Time setting:** approving opens a picker prefilled with the AI's suggested slot, learned from when this account's posts actually drew clicks. The owner can override.
- **Queue ceiling:** at most 10 waiting items; a draft older than 2 days expires and is recorded, so nothing publishes stale.
- **Effect:** the queue cannot grow without bound while the owner is away, and the first thing the owner sees is never a week-old draft.

- Looks correct
- Request changes

[Answer]: Looks correct
