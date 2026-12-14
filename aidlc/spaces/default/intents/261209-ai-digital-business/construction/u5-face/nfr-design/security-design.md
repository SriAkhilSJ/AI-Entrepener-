# Security Design — u5-face

The dashboard is the whole business on one screen. Two controls matter: who can open it, and what leaves in the export.

## 1. Who can open it

| Surface | Session | Notes |
|---|---|---|
| `/` | owner only | `requireOwner` before any read; no anonymous render |
| `/settings` | owner only | the export lives here |
| `POST /api/run` | owner only, 1/min | a public trigger would spend the owner's tokens |
| `GET /api/export` | owner only | streamed to the owner's browser, never stored |

An unauthenticated request is redirected to sign-in, never partially rendered.

## 2. What leaves

The export is the only outbound artefact this unit makes, and it is deliberately not filtered by date — a partial export is a trap for the person who trusts it.

| Included | Excluded, by construction |
|---|---|
| queue items and their decisions | the Instagram token or any fragment of it |
| sales, refunds, click-outs | provider keys, the webhook secret, the encryption key |
| activity entries | card data (never stored anywhere) |
| reach snapshots and weekly readings | nothing is summarised or rounded |

A test greps the produced file for every known secret's prefix and for a token-shaped string; the export route builds its rows from an allowlist of fields rather than spreading a row, so a column added later does not leak by default.

## 3. What is logged

Dashboard renders are not logged per request (there would be one a minute and nothing to learn). The export logs its record count and size — never its content.

## 4. Accepted risks

| Risk | Why accepted | What changes it |
|---|---|---|
| anyone with the owner's session sees everything | one user, one login; a second factor is out of scope | a second user |
| the export is plain JSON on the owner's disk | it must be readable by a person and a spreadsheet | if we ever send it somewhere |
