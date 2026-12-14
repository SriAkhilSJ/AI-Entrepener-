# Functional Design — u3-mind — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.
- [memory:M1] ALWAYS publish, reply or sell only after the owner approves that item in the review queue.
- [memory:M2] NEVER build beyond one user until version one has earned money.

## Q1. [Model] Which model writes the drafts, and how is it paid for?

- A. A hosted API paid per token, with a hard daily cap (u1 already has the meter and the cap)
- B. A local model on the owner's own computer — free, but the app then depends on that computer being on at 04:00
- C. No model in version one: templates and fixed formulas write the captions
- X. Other (please specify)

[Answer]: A. A hosted API paid per token, with the daily cap and lifetime cap already designed in u1. (B breaks the 04:00 run; C cannot write a caption worth approving.)

## Q2. [Model] What happens when the model produces nothing worth posting?

- A. The run records "nothing today" and the queue keeps what it had
- B. The run retries once with a different angle, then records "nothing"
- C. The run drafts something anyway, even if it is weak
- X. Other (please specify)

[Answer]: A. Record "nothing today" honestly; a weak post is worse than no post.

## Q3. [Analysis] How much evidence does a plan change need before it may change what the AI drafts?

- A. One week of figures and one named bottleneck, approved by the owner
- B. Two weeks of figures, so a single odd week cannot trigger a change
- C. No gate: the AI may change its own approach and tell the owner afterwards
- X. Other (please specify)

[Answer]: A. One week plus the owner's approval is enough, because four zero-sale weeks is the stop-loss and waiting two weeks every time would waste half of it.

## Q4. [Stop-loss] Four zero-sale weeks pause the AI. What exactly counts as "a sale" for that counter?

- A. A delivered sale: payment confirmed and the file delivered
- B. A paid sale, whether or not delivery succeeded
- C. Any click on the buy link
- X. Other (please specify)

[Answer]: A. A delivered sale. A payment that never delivered is a defect to fix, not a sign of demand.

## Q5. [Cost] The daily token cap is 4,000. What should happen on a day the AI hits it mid-run?

- A. Stop, keep the drafts already queued, and say the cap was hit
- B. Drop the whole run, so the day has nothing
- C. Raise the cap automatically for that day
- X. Other (please specify)

[Answer]: A. Stop, keep what is already queued, and say so. The cap is a promise to the owner's wallet.

## Assumptions & Open Questions

- The model provider is chosen at deployment, not here; the client is an interface with one implementation per provider, so switching costs one file.
- The estimate used before a run is deliberately generous — a run that is refused costs nothing, a run that overspends breaks a promise.
- The playbook starts empty. Its first entries are written from the first week's own figures, which means the first week's drafts say "testing something new" every time. That is honest, and it is the correct starting state.
- The owner's niche is read from u1's settings at the start of every run; a niche change applies from the next run, never mid-run.
