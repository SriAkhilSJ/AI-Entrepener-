# NFR Design — u1-foundation — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.

## Q1. [Architect] When Instagram or the model fails, how hard should it retry?

- A. Retry once, then report — simple, and a failure is visible rather than hidden
- B. Retry with backoff three times, then report
- C. Never retry automatically — every failure becomes something I must re-time
- D. Not sure — pick what keeps failures visible
- X. Other (please specify)

[Answer]: A. Retry once, then report.

## Q2. [Architect] Should the app cache anything to make screens faster?

- A. No cache — read the database each time; simpler and always current
- B. Cache the reach figures for 5 minutes
- C. Cache everything for a minute
- D. Not sure — pick what stays correct
- X. Other (please specify)

[Answer]: B. Cache reach figures for 5 minutes.

## Consolidated Summary Confirmation

- **Retries:** one automatic retry, then report. Three retries hide a problem behind delay; zero makes every blip a manual job. One is enough to survive a hiccup and still show a real failure.
- **Cache:** reach figures cached for five minutes; everything else read live. Reach is the only read that costs an external call, and a five-minute-stale follower count has never decided anything.

- Looks correct
- Request changes

[Answer]: Looks correct
