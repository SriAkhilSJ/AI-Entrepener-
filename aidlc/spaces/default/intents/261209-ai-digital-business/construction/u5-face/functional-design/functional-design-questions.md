# Functional Design — u5-face — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.
- [memory:M1] ALWAYS keep `main` as the branch work merges into.

## Q1. [Screen] The dashboard's first number — this week's money, or lifetime money?

- A. This week first, lifetime second — "how am I doing right now" is the question you actually ask
- B. Lifetime first — the total is the scoreboard
- X. Other (please specify)

[Answer]: A. This week first, then lifetime. (Kept from the approved mockups, which already put the week first.)

## Q2. [Export] What should the export contain, given it is the only way out of this app?

- A. Everything the app recorded, as one JSON file — drafts, decisions, sales, refunds, click-outs, activity, reach, weekly readings
- B. Only the money — sales, refunds, click-outs
- C. A human-readable summary plus the raw file
- X. Other (please specify)

[Answer]: A. Everything, as one JSON file. A summary can be made from raw data; raw data cannot be recovered from a summary.

## Q3. [Behaviour] While the AI is paused, what should the Run now button do?

- A. Disabled, with one sentence explaining why and where to go
- B. Enabled, and pressing it runs anyway
- C. Hidden
- X. Other (please specify)

[Answer]: A. Disabled, with the reason and a link to the reading. A button that cannot work should not invite a press — the same rule u1's approve button follows.

## Assumptions & Open Questions

- This unit owns no entities: every number is read from u1's fold or from a screen u3/u4 already built.
- The embedded screens are imported as components, not copied and not iframed, so there is one implementation of each.
- A refresh of reach may be triggered after the response is sent, never before — the 3-second budget wins.
