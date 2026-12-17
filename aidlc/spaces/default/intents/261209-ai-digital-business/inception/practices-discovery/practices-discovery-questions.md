# Practices Discovery — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is posted or sold."
- [scope] Workflow-selected scope: `mvp`.

## Q1. [Release engineer] How should the work be kept?

- A. One line — everything goes straight to `main`, no branches
- B. A branch per change, merged into `main` when it works
- C. A branch per change, merged into `develop`
- D. Not sure — pick the simplest
- X. Other (please specify)

[Answer]: B. A branch per change, merged into `main` when it works.

## Q2. [Release engineer] Build a thin end-to-end slice first? A walking skeleton is a minimal version that runs the whole way through, built first to prove the pieces connect before the real features go in.

- A. Yes — build one thin slice that works end to end, then add features
- B. No — build each part fully as we go
- C. Not sure — pick what is safest
- X. Other (please specify)

[Answer]: A. Yes — one thin slice that works end to end, then add features.

## Q3. [Quality engineer] How much testing?

- A. Tests written after the code, for the important parts
- B. Tests written first, before the code (TDD)
- C. No tests for now — move fast, test by using it
- D. Not sure — pick a sensible default
- X. Other (please specify)

[Answer]: A. Tests written after the code, for the important parts.

## Q4. [Release engineer] Where will it run?

- A. On my own computer only, for now
- B. On free hosting, reachable from the internet
- C. On a paid host — I will pay beyond the ₹100–500
- D. Not yet decided
- X. Other (please specify)

[Answer]: B. Free hosting — Vercel or Render free tier. No paid host. (The owner noted app building costs money; the web version on a free tier stays at zero.)

## Q5. [Developer] What code style?

- A. Defaults only — no extra rules, whatever the tools do out of the box
- B. A formatter (Prettier or similar) and a linter, run automatically
- C. No preference
- X. Other (please specify)

[Answer]: C. No preference — defaults are fine.

## Consolidated Summary Confirmation

- **Way of working:** two people build this project; the product keeps one owner account. A branch per change, with a pull-request review, merged into `main` when it works.
- **First build:** one thin end-to-end slice that runs the whole way through, then features added on top.
- **Testing posture:** tests written after the code, for the important parts.
- **Where it runs:** free hosting — Vercel or Render free tier. No paid hosting.
- **Code style:** no preference; tool defaults are fine.

- Looks correct
- Request changes

[Answer]: Looks correct
