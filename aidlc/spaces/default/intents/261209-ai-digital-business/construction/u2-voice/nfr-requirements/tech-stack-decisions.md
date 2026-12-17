# Tech Stack Decisions — u2-voice

This unit adds no service. It uses u1's stack and adds one client library and one secret. Anything that would add a bill is refused by CO1 and by the project's own rule.

| # | Decision | Choice | Free? | Why this, and what was rejected |
|---|---|---|---|---|
| 1 | Platform access | **Instagram Graph API** over HTTPS with a bearer token | yes | the only sanctioned way to post to a Professional account. The Basic Display API was rejected: it cannot publish. Scraping was rejected: it breaks the terms and gets accounts closed |
| 2 | Credential model | **one long-lived token, pasted, encrypted at rest** (owner's answer Q1) | yes | no app review, no OAuth callback, no second secret to keep alive. Rejected: full OAuth (weeks of review before the first post), third-party schedulers (they hold the account, and they are not free) |
| 3 | HTTP client | **`fetch` built into Node 24** | yes | no dependency, and the timeout is ours to set. Rejected: `axios` (a dependency for nothing) |
| 4 | Token encryption | **AES-256-GCM via `node:crypto`** with a key from `TOKEN_ENCRYPTION_KEY` | yes | authenticated encryption in the standard library. Rejected: a KMS (a paid service), storing the token plain (unacceptable) |
| 5 | Image delivery | **Cloudflare R2 public bucket**, object names from a CSPRNG | yes | already in the stack for the product files; public read is a bucket setting, not a service. Rejected: signed URLs (they expire before a scheduled post), making the private bucket public (it holds unreleased products) |
| 6 | Image rendering | **code-drawn template** (product cover + headline) | yes | no per-image cost. Rejected: AI image generation (paid per picture), stock photos (licence risk at this budget) |
| 7 | Scheduling | **u1's existing clock** (Cloudflare Worker, 5-minute tick) | yes | the only clock in the system. Rejected: a second scheduler (two clocks is how double-posts happen) |
| 8 | Read cadence | **hourly comments, 6-hourly then daily reach** (owner's answer Q5) | yes | inside the platform's per-account allowance with margin. Rejected: every 5 minutes (asks for a rate-limit ban) |
| 9 | Retry policy | **no timer retries; hold and one owner action** (owner's answer Q2) | yes | a timed retry of an ambiguous call is how a post goes out twice. Rejected: blind retry after an hour (no mechanism in u1, and unsafe) |
| 10 | Test doubles | **a recorded `fetch` stub** with fixture responses | yes | every failure path is exercised without touching the real account. Rejected: hitting the live API in CI (rate limits, and a real post) |

## Secrets this unit needs

| Variable | What it is | Who sets it | When |
|---|---|---|---|
| `TOKEN_ENCRYPTION_KEY` | 32 random bytes, base64, for AES-256-GCM | the owner, once at deployment | deployment, not now |
| `R2_PUBLIC_BASE_URL` | the public bucket's host | the owner, at deployment | deployment |
| the Instagram token itself | pasted into Settings, never in an environment variable | the owner, in the app | after deployment, when they have the account |

The token deliberately **does not** live in an environment variable: it must be revocable and rotatable from the app by someone who is not reading a deployment dashboard.

## What this unit does not decide

The model provider (u3), the payment provider (u4), the dashboard's charts (u5). This unit only publishes and reads.
