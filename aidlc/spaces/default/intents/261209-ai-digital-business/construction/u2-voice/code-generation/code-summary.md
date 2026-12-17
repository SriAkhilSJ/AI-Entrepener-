# Code Summary — u2-voice

**Stage:** code-generation · **Date:** 2026-12-10 · **Status:** complete; `npm run ci` green end to end, including after the review-repair pass in §7.

The Instagram connection, the publish handler, the read handler and `/connection`. It is the only part of the software that talks to the platform, and the only part that can post twice — so almost every decision below is about making a second call impossible or a secret unreadable.

---

## 1. What was built

### The unit (`src/foundation/voice/`)

| File | What it does |
|---|---|
| `publish.ts` | One item, one call, one truthful report. Idempotence → connection (BR1.1) → approved body (BR2.1) → hashtags → buy link (BR5.3) → image `HEAD` (BR5.1) → write `pending` → one platform call → C2 + C6b + one activity line. Holds `VoiceContext`, `buildVoiceContext`, `VOICE_SENTENCES` and the test seam `setVoiceContextFactory`. |
| `read.ts` | Reconciles stranded `pending` rows first (BR2.6), then comments by cursor, then reach on the 6-hourly-then-daily cadence, at most 20 posts. One read in flight per process. Also `resolveOwnerAnswer`, which closes our row when the owner answers "did it post?". |
| `connection.ts` | The three words, connect / re-authorise / disconnect, the token's short life, and `tokenFor` (the one caller of decrypt). |
| `registration.ts` | Registers `publish` and `read`, nothing else; a no-op for a kind that already has a handler. |
| `store.ts` | Reads and writes for `AccountLink`, `Publication`, `ConnectionCheck`. No decisions. |
| `platform/credentials.ts` | AES-256-GCM encrypt/decrypt, token normalisation and the screen's 40-character rule, `scrubSecret`. |
| `platform/client.ts` | One `fetch`: 20 s timeout, `redirect: 'manual'` everywhere, error mapping to our sentences, the image URL guard, and refusal to build a live client. |
| `platform/shapes.ts` | zod shapes for every request and response, the metric mapping, and the sentence trimmer. |

### The surface

- `src/app/api/connection/route.ts` — `GET`, `POST`, `DELETE`, owner session, same-origin, 5/min per address. No verb ever returns the token or the ciphertext.
- `src/app/connection/page.tsx` + `connection-panel.tsx` — the state as a heading and a sentence, a password field with a visible label, a confirmation before disconnect, the last five checks.
- `src/app/layout.tsx` — one site-wide banner: `needs_reauthorisation` names the problem and offers Re-authorise; `not_connected` says to connect (AC2.1.1). Both are text, never colour alone.
- `src/app/queue/queue-board.tsx` — **Post it now** on a held card (a re-time to the next tick through u1's `reapprove`, so the approval still stands), beside the existing **Did it post?** on an unknown one.
- `src/app/nav.tsx` — a Connection link, so the screen is reachable from every page.
- `src/db/schema.ts` + `drizzle/0001_voice.sql` + `drizzle/0002_owner_answer.sql` — three tables, additive only. `publication.attempt_id` is unique; `publication_state_attempted_idx` covers both the reconciliation and reach queries; the database itself refuses a token without an expiry, an expiry without a token, and a `connected` row with no token. `publication.owner_answer` (0002) is the durable marker the review's finding 4 added — see §7.
- `src/shared/env.ts` + `.env.example` — `TOKEN_ENCRYPTION_KEY`, `R2_PUBLIC_BUCKET`, `INSTAGRAM_LIVE` documented; `assertTokenEncryptionKey()` in env.

---

## 2. Key decisions

1. **The client cannot be built against the live host.** `createPlatformClient()` with no base URL, or with the real one, throws `LiveCallRefused` unless `INSTAGRAM_LIVE=1`. Every test passes `STUB_BASE_URL`, and `tests/voice/platform/live-guard.test.ts` fails the suite if any test file names the real host or sets `INSTAGRAM_LIVE=1`.
2. **The token is scrubbed at the single choke point.** Every platform response passes through `call()`, which runs `scrubSecret(sentence, token)` before building a failure. A platform that echoes the credential in its error can therefore reach neither a card nor a log line.
3. **Idempotence is checked before any pre-call check** — see Deviations 1.
4. **A read builds no platform client.** `readConnection`, `connectionHistory`, `disconnect`, `markNeedsReauthorisation` and `tokenFor` take `{ db, now }` (plus `key` for decrypt), so `/connection`, the banner and `DELETE` work in a build with no live permission. Only `connect` needs the client.
5. **Voice tables are cleared by voice tests, not by u1's seed.** `tests/voice/helpers.ts#clearVoice` truncates the three tables; `src/db/seed.ts` is untouched.
6. **Comments use the platform comment id as `eventId`**, so a replayed read is absorbed by the fact store rather than counted twice.
7. **Reach events hash `(postRef, capturedAt)`**, so two passes in the same second cannot double-count.

---

## 3. Test coverage

Real numbers from the final `npm run ci` (after the repair pass):

| Suite | Result |
|---|---|
| `npx vitest run --coverage` | **34 files, 409 tests passed, 0 failed** |
| Statements | **91.25%** (5346/5858) |
| Branches | **75.92%** (1088/1433) — threshold 75 |
| Functions | **89.85%** (248/276) |
| Lines | **91.25%** — threshold 80 |
| `npx playwright test` (whole suite) | **24 passed** (9 u2 specs + 10 screens + 4 screen scans + first-paint) |
| `npm run test:e2e` (inside ci) | **23 passed** |
| `npx tsc --noEmit`, `npx eslint .` | clean |

`tests/voice` holds 94 of those tests: publish 12, idempotence 6, read 11, connection 17, ssrf 11, store 7, schema 8, platform client 10, shapes 10, live-guard 2. The two security/API files add `no-secrets` 6, `api/connection` 9, `api/queue-actions` 8.

**Tests written but not run: none.** Every test file in the manifest was executed in the final `npm run ci` run above.

A note on where the coverage is thin: `src/app/api/connection/route.ts` is the lowest file at 75.18% — the `GET`/`DELETE` live-refusal branches cannot be reached once those verbs stopped building a client, and the `POST` refusal needs a build without `INSTAGRAM_LIVE`. The aggregate floor is what the Testing Contract sets, and it holds; this is recorded rather than papered over.

---

## 4. Deviations

1. **`hold` (C6b) runs before the C2 report for a held outcome.** C2 alone moves `publishing → held` but leaves `queue_items.error_message` null, and the queue card renders `errorMessage` — so the owner would see a held card with no sentence, which is exactly what AC7.1.1 forbids. `refuseBeforeCall` and the post-call failure path therefore call u1's own `hold()` first (it writes the sentence, clears the consumed schedule and writes the activity line), then `recordPublishResult` to close the attempt and record the decision. `recordPublishResult` has no `publish_failed` transition out of `held`, so it leaves the item held. net effect: one activity line (`hold`), one decision (`publish_failed`), one Publication row. No u1 file was changed for this.
2. **Idempotence is checked before the body, hashtag, buy-link and image checks**, not third as functional-spec §2 numbers them. For a first call the effect is identical; for a repeat it is the difference between "no second platform call" (BR2.2) and "a second image `HEAD`, then no second post". BR2.2 wins.
3. **A sixth module, `store.ts`.** `logical-components.md` names five modules; the plan's Step 5 names a repository layer. `store.ts` is that layer and carries no decisions.
4. **The encryption-key boot check is production-only.** `assertTokenEncryptionKey()` throws in `NODE_ENV=production` from the tick route, and every decrypt/encrypt path also fails closed with one sentence. Development and test keep working so the queue loads before the owner has connected anything — and so u1's suite, which has no key, still runs. A missing key can only ever matter where a token is stored, and that is production.
5. **`src/app/api/tick/route.ts` and `src/app/api/queue/route.ts` were touched.** Tick registers the two handlers (`ensureVoiceRegistered`, `hasJob`-guarded so a test keeps its own stub). Queue calls `resolveOwnerAnswer` after `resolveUnknown` succeeds, because u1 holds no Publication table and would otherwise leave our row `unknown` after the owner answered. Both are integration seams, not changes to u1's state machine; all of u1's suites stayed green.
6. **`publication.queue_item_id` and `publication.attempt_id` are bare uuids, not foreign keys.** This follows u1's own cross-unit precedent (`pending_trigger`), keeps `TRUNCATE queue_item CASCADE` from surprising u1's fixture reset, and leaves the unit's history intact if a queue item is removed. `account_link_id` does carry an FK (`set null` / `cascade`), because those rows are ours end to end.
7. **`src/db/indexes.ts` was not extended.** It is u1's register and its test walks it; the new indexes live on the tables in `schema.ts` and are asserted directly in `tests/voice/schema.test.ts`. Adding them to the register would have edited a u1 file and its test contract for no gain.
8. **A post is two HTTP calls** (container, then publish), a reply is one. The idempotence test asserts the recorded request count, so "one platform call" means one *publish action*, and the numbers are explicit in the test rather than implied.
9. **An owner-confirmed `posted` row reports `platformPostId: 'owner-confirmed'` if the handler is ever called again for that attempt.** C2 requires exactly one of an id or a failure, and there is no real id. It is a marker in a decision body, not a claim the platform made.
10. **`playwright.config.ts` gained `TOKEN_ENCRYPTION_KEY` and `R2_PUBLIC_BASE_URL`** for the dev server, and `package.json`'s `test:unit` / `test:e2e` now include this unit's files. Both are build configuration the plan's Step 13 asks for.
11. **A red e2e test was corrected, not loosened.** `connection.spec.ts` first asserted that `Tab` from the token field lands on Verify with the field empty. A disabled button is not in the tab order, so the assertion was impossible, not the UI wrong. The test now asserts both halves — disabled ⇒ skipped, filled ⇒ focused — which is strictly more than before. The red run is recorded here: `8 passed, 1 failed`, `Received: inactive`, `<button disabled …>`.
12. **`LiveCallRefused` in a route answers in its own words.** The first e2e run exposed `connection.crashed` returning "the database is not responding" when the real cause was a build with no live permission. `POST` now returns `503 PLATFORM_UNAVAILABLE` with "This build is not allowed to reach Instagram. Set INSTAGRAM_LIVE=1 on the server and restart." — and the test asserts that sentence.

---

## 5. Built beyond what an upstream artifact asked for

| Item | Why it exists | Where it is recorded |
|---|---|---|
| A site-wide banner for `not_connected`, alongside the `needs_reauthorisation` one | AC2.1.1 says *every* screen must say to connect; BR1.3 only describes the re-auth banner. One banner with a Connect link satisfies the AC without inventing a new state. | `src/app/layout.tsx`, `tests/e2e/disconnected.spec.ts` |
| `resolveOwnerAnswer` and the `queue` route hook | entities.md says an unknown becomes `posted` (confirmed, no id) or `failed` on the owner's answer. u1 cannot do it and holds no table for it, so the answer would otherwise leave the row `unknown` and keep asking. | this file, Deviation 5 |
| `countUnknownPublications`, `recentConnectionChecks`, `listUnknownPublicationsForItem` | The badge M3 describes and the history list §7 describes need them; `recentConnectionChecks` and `listUnknownPublicationsForItem` are used by the screen and the answer path, `countUnknownPublications` is exercised by `store.test.ts` and left for u5's dashboard count. | `src/foundation/voice/store.ts` |
| `tests/voice/platform/live-guard.test.ts` | The plan's Step 13 asks CI to fail if a test constructs a live client; this is that guard, as a test rather than a shell grep. | `ci.yml`, this file |
| `FAILURES` fixtures in `tests/voice/platform/stub.ts` | Step 2 asks for ok/401/403/429/500/timeout/redirect fixtures; they are exported so every failure path is one named constant. | this file |
| `tests/voice/platform/shapes.test.ts` | Added only because the branch floor failed by one branch (74.98%). These are real branches — string metrics, negative counts, URL-only sentences — not padding. | this file, §3 |

## 6. What this unit deliberately does not do

Drafting captions or replies (u3), rendering covers (u4), the dashboard count (u5). It publishes what it is handed and reads what the platform says. Nothing here calls the platform in any test, and nothing here can produce a second post for one attempt.

## 7. Repair — review findings

Four findings fixed, each proved by a test that was watched failing with the fix removed (one mutation, one targeted run, then restored). Final counts after the repair: **409 tests, 34 files, 0 failed**; lines/statements **91.25%**, branches **75.92%**, functions **89.85%**; `npm run ci` green including 23 Playwright tests.

| # | Finding | Fix | Proving test | Red with the fix removed |
|---|---|---|---|---|
| 1 (Major) | A listing's caption was never compared with the approval: only `item.body` was, and u1's `takeApproved` had already set `item.body` from that same approval, so the check compared a value with itself. A listing with an unchecked caption published. | `publish.ts` now requires `listing.caption` to equal the approved body and refuses otherwise with **"the caption changed after approval"** (`CAPTION_CHANGED`); the approved text is what is sent. | `tests/voice/publish.test.ts` › *sends nothing when a listing caption differs from the approved text* | Guard disabled: `expected [ … ] to have a length of +0 but got 2` — two requests, published. |
| 2 (Minor) | The reach dedupe test could not reach the dedupe: the six-hour cadence returned early, so the `(postRef, capturedAt)` hash was never exercised. | The test now makes the post due again by hand at the same `NOW`, so a second insights fetch really happens and the hash must absorb it. | `tests/voice/read.test.ts` › *absorbs a second reach reading taken at the same instant into one fact* | Hash salted with `Date.now()`: `expected '2' to be '1'` — two facts. |
| 3 (Minor) | The idempotence suite survived deleting the guard: no fixture carried an `imageRef`, so the "no second `HEAD`" ordering was never observed. | New case with an `imageRef`: the second delivery must add zero requests, image check included. | `tests/voice/idempotence.test.ts` › *makes no second call and no second image check for one attempt* | Early return disabled: `expected 4 to be 3` — a second `HEAD`. |
| 4 (Minor) | The u1 queue seam logged a failure and moved on, leaving the Publication `unknown` with no path back. | The answer is written to the row first (`publication.owner_answer`, migration `0002_owner_answer.sql`), then applied; a failed apply is deferred, and `readPlatform` applies any recorded answer **before** reconciling, so it cannot be overwritten by "close it as unknown". | `tests/api/queue-actions.test.ts` › *keeps the answer on the row when applying it fails, and the next read closes it* | Marker write removed: `expected null to be 'posted'` — the answer vanished and the row would strand. |

Finding 1 has a real consequence worth recording: because u1's `approve` stores `item.body` and a listing sends `listing.caption`, a listing now publishes only when those are the same text. u3 must draft a listing so its caption is the body it asks the owner to approve; otherwise the card is held with "the caption changed after approval" rather than posted with an unchecked caption. That is the correct trade — a held listing is recoverable, an unchecked caption is not — but it is a dependency on u3's drafting contract, not something this unit can decide alone.
