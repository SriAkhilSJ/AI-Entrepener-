# CI/CD Pipeline — u5-face

## 1. What the pipeline gains

| Step | Command | Blocks merge? | Why |
|---|---|---|---|
| Dashboard e2e | `npx playwright test tests/e2e/dashboard.spec.ts` | yes | money first, in reading order |
| Export test | `npx vitest run tests/face/export.test.ts` | yes | every record present, no secret in the file |
| First-paint budget | the existing throttled profile step | yes | 3 s on Fast 3G, asserted on `/` |
| Accessibility | the existing axe step | yes | `/` and `/settings` join the scan |
| Bundle guard | a check that no charting package is in the client chunk | yes | the budget is a client-bundle property |

## 2. What the pipeline must never do

| Never | Why |
|---|---|
| seed production data into a screenshot | the dashboard shows real money |
| assert on a formatted ₹ string without seeding the paise | a flaky money test gets deleted, and then it protects nothing |

## 3. Deployment

No migration, no new variable, no new route beyond `/` and `/settings`. Rollback is redeploying the previous commit; nothing else can be out of step.

## 4. The manual gate

1. Open `/` on your phone. Count to three. If the money is not there, it failed.
2. Press **Run now**, and read the sentence you get back.
3. Open Activity and check today's lines match the run.
4. Export, and open the file. Confirm you can find a sale, a decision and a reach reading in it.
