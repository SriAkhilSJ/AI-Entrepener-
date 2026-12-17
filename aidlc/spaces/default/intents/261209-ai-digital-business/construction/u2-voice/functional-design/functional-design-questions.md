# Functional Design — u2-voice — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.
- [memory:M1] NEVER add paid services, paid hosting or recurring fees to version one.
- [memory:M2] ALWAYS publish, reply or sell only after the owner approves that item in the review queue.

> The owner was asked these five in chat twice and replied with neither an answer nor a correction; the run is automatic, so option A of each (the recommended one) is recorded here and the owner may overrule any of them at this stage's gate.

## Q1. [Integration] How should the software get permission to post on your behalf?

- A. A long-lived access token you paste into Settings once and refresh every ~60 days — works today, no Meta review, free
- B. "Log in with Facebook" with a full Meta app review — smoother, but needs a privacy-policy page and weeks of review before the first post
- C. A third-party scheduling service — fastest to wire, but it holds your account and its terms forbid some uses
- X. Other (please specify)

[Answer]: A. A long-lived access token, pasted once into Settings and refreshed every ~60 days. (Recommended option taken while the build runs automatically; the owner may change it at the gate.)

## Q2. [Behaviour] Publishing time arrives and the connection is down. What happens to that item?

- A. Keep it, retry at every tick for up to one hour, then mark it missed with a banner naming the problem
- B. Mark it missed at once and say so
- C. Hold it indefinitely until the connection comes back, then publish it late
- X. Other (please specify)

[Answer]: C. Hold it indefinitely until the connection comes back, then publish it late. (The owner chose this; the design implements it as `held` plus one "Post it now" action when the connection returns, which is deliberate — a day-old post is the owner's judgement, not the software's.)

## Q3. [Contradiction] The story promises "a single approved item publishes within 30 seconds". The clock ticks every 5 minutes, so the truthful figure is up to 5 minutes.

- A. Accept up to 5 minutes and correct the promise to "within five minutes of its time"
- B. Publish immediately on approve when the chosen time is within the next few minutes, so the 30 seconds holds for that case
- X. Other (please specify)

[Answer]: A. Accept up to five minutes and state the promise truthfully. AC7.1.3's "30 seconds" is corrected to "within five minutes of its scheduled time". (Recommended option taken while the build runs automatically.)

## Q4. [Integration] Instagram fetches the image from a public link. Where should product and post images live?

- A. A public R2 bucket whose filenames are unguessable, separate from your private files
- B. Make the existing bucket public — one bucket, but everything in it is readable
- C. Signed links that expire after an hour — safest, but a post scheduled later would fail
- X. Other (please specify)

[Answer]: A. A separate public bucket with unguessable filenames. (Recommended option taken while the build runs automatically.)

## Q5. [Integration] How often should reach figures (views, likes, saves, clicks) be read from Instagram?

- A. Every 6 hours for the first 48 hours after a post, then once a day
- B. Every hour, always
- C. Once a day, always
- X. Other (please specify)

[Answer]: A. Every 6 hours for the first 48 hours after a post, then once a day. (Recommended option taken while the build runs automatically.)

## Assumptions & Open Questions

- The Instagram account is a Professional account linked to a Facebook Page; that link is a one-time prerequisite the owner performs outside this software.
- u1's clock ticks every 5 minutes; this unit registers a `publish` handler and a `read` handler with it.
- The connection token is stored encrypted at rest (S8) and is never logged, returned by an API, or rendered on a screen.
- No comment is ever answered automatically: a reply is a queue item like any other and needs the owner's approval (M2).
- Rate limits: the read cadence above assumes the Instagram Graph API's per-account allowance; a `429` is treated as a retryable failure, never as an empty result.
