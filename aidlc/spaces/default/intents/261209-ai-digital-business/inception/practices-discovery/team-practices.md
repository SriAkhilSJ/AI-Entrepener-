# Team Practices

## Way of Working

- **Integration branch**: main
- A branch per change, merged into `main` when it works. No long-lived branches, no `develop`.
- Two people build this project; the product keeps **one owner account**. Every product decision and approval is the owner's.
- A branch per change, with a pull-request review before merging to `main`.
- The first build is a thin end-to-end slice, then features are added on top.
- The owner is the only approver of anything public; the agent prepares and the owner decides.

## Walking Skeleton

We build a thin end-to-end slice first: a minimal version that runs the whole way through — connect, draft, approve, publish, record — before any feature is built out. The slice proves the pieces connect.

## Testing Posture

- **Methodology**: test-after
- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.
- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.
- Existing tests must stay green when a change lands.
- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam.

## Deployment

- Free hosting: Vercel preferred, Render free tier acceptable. No paid hosting in version one.
- Rationale: the budget is ₹100–500 one-time; a monthly host bill would break it, and Render's free tier sleeps when idle.
- No app-store build in version one: store fees and review time are both real costs.
- Deploy from `main` on merge; there is no staging environment at this scale.

## Code Style

- No team-specific style rules. Tool defaults are the standard.
- Use the framework's or language's own formatter and linter defaults rather than hand-written rules.
- Readability for a non-technical owner matters more than idiom: clear file names and short functions beat clever abstractions.
