# Security Design — u2-voice

How S17–S30 are met. The unit's whole risk is one secret, so the design is built around giving that secret the smallest possible life.

## 1. The token's journey

```
owner pastes  →  verify (one read call)  →  AES-256-GCM encrypt  →  Postgres (ciphertext, nonce, tag)
                                                    │
on publish/read ────────────────────────────────────┘
      →  decrypt in memory  →  Authorization header  →  fetch  →  discard
```

| Stage | Control | Requirement |
|---|---|---|
| pasted | `type="password"`, never logged, cleared on response | S19, Y3 |
| verified | one read call; failure stores nothing and returns the platform's sentence | S22, S27 |
| stored | `iv` + `authTag` + `ciphertext` in one column; key from `TOKEN_ENCRYPTION_KEY` | S17 |
| decrypted | only in `platform/credentials.ts`, imported only by the publish, read and connection-check paths | S18 |
| used | `Authorization: Bearer …` header only; never a query parameter | S20 |
| discarded | local variable goes out of scope; no module-level cache, no memoisation | S18 |

**Why GCM and not CBC:** the tag makes a tampered ciphertext an error rather than a wrong token, and a wrong token is a failed login attempt against the owner's account.

**Key rotation:** changing `TOKEN_ENCRYPTION_KEY` makes the stored token undecryptable. That is the designed behaviour: the app reports `needs re-authorisation` and asks for the token again rather than silently failing. It is written down so nobody "fixes" it by storing the token in plain text.

## 2. The redaction boundary

One logger (u1's S7) with a structured field allowlist. A token can only reach a log through:

- a caught error whose message contains the request — so `fetch` errors are re-wrapped into our own sentence before logging;
- a platform response echoed back — so the response body is mapped to a known sentence, never passed through;
- an activity line — which is written from typed fields, not from a request dump.

**A test asserts all three**, with a token-shaped string planted in a response body.

## 3. The image link (S24, S25)

| Control | Design |
|---|---|
| object name | `posts/<32 hex chars>.jpg` from `crypto.randomBytes(16)` — 128 bits, not derived from the product or the date |
| bucket policy | public **read** on `posts/` only; no list permission; the private product bucket is a different bucket |
| URL check before the call | parse the URL, allow only `https`, require the host to equal `R2_PUBLIC_BASE_URL`'s host, resolve it once, refuse private/loopback/link-local ranges, and refuse any redirect (`redirect: 'manual'`) |

The check runs on **our own** generated URL, not on anything a model returned. That is the real control: a draft cannot supply a URL that gets fetched, because the publish path builds the URL from `imageRef` and the configured base.

## 4. Endpoints

| Route | Session | Limit | Notes |
|---|---|---|---|
| `GET /api/connection` | owner | reads u1's rate limit | returns state, handle, expiry, newest check — never the token |
| `POST /api/connection` | owner | 5/min per address (S30) | verifies before storing |
| `DELETE /api/connection` | owner | 5/min | destroys ciphertext and expiry |

All three sit behind u1's `requireOwner` and the same-origin check (S11). There is no inbound platform webhook (S28), so there is no third route.

## 5. Failure behaviour that is a security decision

| Trigger | Behaviour | Why |
|---|---|---|
| 401 from the platform | `needs_reauthorisation`, banner, item held | retrying a dead token is how accounts get locked |
| 403 with a policy message | held with the platform's sentence | the owner must see the platform's own reason, not "error" |
| 429 | no cursor movement, retry next hour | a rate-limit ban is a self-inflicted outage |
| decrypt failure | `needs_reauthorisation` with "the saved connection could not be read" | never fall back to an unencrypted copy, because none exists |
| key absent at boot | the app refuses to start, with a plain sentence | a missing key means every stored token is unreadable; failing loudly beats failing per-request |

## 6. What this design accepts

- **A stolen database dump plus the environment key** is a working token. Nothing on a free tier fixes that; the mitigation is that the dump alone is useless and the key never sits in the database.
- **The public image bucket** is readable by anyone with the URL. The images are the posts themselves, which are public by nature.
- **No app-level 2FA on the connection screen.** The owner's account is a single-user system behind their own login; adding a second factor for one action is out of scope for version one.
