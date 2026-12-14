# CI/CD Pipeline — u2-voice

This unit adds steps to the pipeline that already exists (`.github/workflows/ci.yml`, u1's `npm run ci`). It adds **no job, no secret and no paid minute beyond the existing run**.

## 1. What the pipeline gains

| Step | Command | Blocks merge? | Why |
|---|---|---|---|
| Unit tests for this unit | `npx vitest run tests/voice tests/api` | yes | the handler, the state machine, the token round-trip |
| Platform stub suite | `npx vitest run tests/voice/platform` | yes | every failure path, with a recorded `fetch` |
| Secret scan | `npx vitest run tests/security/no-secrets.test.ts` | yes | a planted token must never reach a log line |
| SSRF suite | `npx vitest run tests/voice/ssrf.test.ts` | yes | `localhost`, an internal IP, and a redirecting host are all refused |
| Accessibility of the connection screen | the existing Playwright + axe step | yes | the fifth screen joins the scan |
| Coverage floor | the existing 80% line check on the full suite | yes | the scope floor, unchanged |

## 2. What the pipeline must never do

| Never | Why |
|---|---|
| Call the real Instagram API | it would post from CI, and it would burn the owner's rate limit |
| Hold a real token | a CI secret that can post is a liability with no upside |
| Run against a real database | u1's choice, unchanged: PGlite |
| Upload to the public bucket | the stub's `fetch` covers the upload path; the bucket stays clean |

The guard is mechanical: the test setup refuses to run if `INSTAGRAM_LIVE=1` is absent **and** fails if any test constructs a client with a real base URL. A live smoke test is a manual step the owner runs on their own machine, never in CI.

## 3. Deployment

The deploy is u1's: push to `main` → GitHub Actions → Render redeploys → `/api/health` checked. This unit adds three deploy-time facts:

| Fact | Consequence |
|---|---|
| a new column set (three tables) | the migration runs before the new code serves traffic (Render's release step) |
| a new environment variable | a missing `TOKEN_ENCRYPTION_KEY` fails the boot; Render keeps the previous instance alive, so the site does not go dark |
| a new bucket | created once by hand, not by CI; recorded in the runbook so it can be rebuilt |

## 4. Rollback

| Failure | Rollback |
|---|---|
| new code breaks publishing | redeploy the previous commit; the migrations are additive, so the old code still reads the old columns |
| the token cannot be decrypted after a key change | paste the token again; no rollback needed |
| the public bucket is misconfigured | flip the bucket to private; items are held with "the image isn't reachable" and nothing posts badly |

Migrations in this unit are **additive only** (new tables, new nullable columns). That is deliberate: a rollback that needs a down-migration is a rollback nobody can run at 11pm.

## 5. The manual gate before the first real post

CI can prove the code; it cannot prove the account. One manual checklist, run once by the owner with the app open:

1. Paste the token, confirm the state reads `Connected` and the handle is right.
2. Approve one item for two minutes' time.
3. Watch it publish; confirm the activity line names it.
4. Confirm the image on the post is the right one.
5. Disconnect, approve another item, confirm it is held and nothing posts.
6. Reconnect, press "Post it now", confirm it goes.

Step 1 is the only one that needs the owner's account. The rest prove the loop.
