# CI Pipeline — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [memory:M1] ALWAYS keep `main` as the branch work merges into.
- [memory:M2] ALWAYS run on free hosting in version one.

## Q1. [Gate] What must pass before anything reaches `main`?

- A. The whole chain: type check, lint, all tests with the coverage floor, the production build, the browser suite — and no bypass
- B. Type check and tests only; the rest on a nightly run
- C. Nothing automatic; the owner runs it when they remember
- X. Other (please specify)

[Answer]: A. The whole chain, no bypass. There is one person and one branch: a gate that can be skipped is a gate that will be skipped at 11pm.

## Q2. [Deploy] What happens when `main` moves?

- A. Render redeploys, the migration runs first, then a health check; a failure keeps the previous instance alive
- B. Deploy on a tag, by hand
- C. Deploy on a schedule
- X. Other (please specify)

[Answer]: A. On merge, with the health check as the proof, and the previous instance kept alive on failure.

## Q3. [Secrets] What if a live key is present in CI?

- A. The workflow refuses to run at all
- B. It runs and warns
- C. It runs normally
- X. Other (please specify)

[Answer]: A. It refuses. A CI run that can post to Instagram or take a payment is an incident waiting for a typo.
