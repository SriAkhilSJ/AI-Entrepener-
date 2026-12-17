# NFR Requirements — u1-foundation — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.

## Q1. [Architect] How strict should the login be?

- A. Email + password, rate-limited, 30-day session — simple and adequate for one user
- B. A + a second factor (authenticator app) on every new device
- C. A magic link by email instead of a password
- D. Not sure — pick the simplest that is safe
- X. Other (please specify)

[Answer]: D — left to the builder. **Chosen: A.** One user, one account, no public signup; a rate-limited password with a 30-day session is adequate, and a second factor on a tool you open daily is friction that buys little at this scale. If the app ever serves a second person, B becomes the floor.

## Q2. [Architect] How much history should the record keep in the app itself?

- A. Everything, forever, with export — storage is small at this scale
- B. Everything in the database; the UI shows the last 90 days
- C. 90 days only, older is deleted
- D. Not sure — pick what keeps the audit useful
- X. Other (please specify)

[Answer]: D — left to the builder. **Chosen: A.** The whole point of the record is that the reasoning survives; deleting it would make the stop-loss and the playbook unlearnable. Volume at one user is kilobytes a day, and the export already exists.

## Consolidated Summary Confirmation

- **Login:** email + password, rate-limited, 30-day session. No second factor, no signup.
- **History:** everything kept forever, exportable. Nothing pruned.
- **Reasoning:** the record is the product's memory; a pruned record cannot explain a decision six months later.

- Looks correct
- Request changes

[Answer]: Looks correct
