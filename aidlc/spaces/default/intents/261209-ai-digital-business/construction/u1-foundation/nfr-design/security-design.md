# Security Design — U1 Foundation

Derived from `nfr-requirements/security-requirements.md`.

## NFR2.1 — Password storage

- `argon2id` with memoryCost 19456 KiB, timeCost 2, parallelism 1 (OWASP baseline). The hash string is the only form stored; a wrong password never short-circuits before the verify call, so timing does not leak whether the account exists.

## NFR2.2 — Sessions

- A 256-bit random session id in an `HttpOnly; Secure; SameSite=Lax` cookie. The server holds the session row with `expiresAt` and `revokedAt`. Idle expiry is enforced by sliding `expiresAt` on use, capped at 30 days; `revokedAt` wins immediately (NFR4.6).

## NFR2.3 — Sign-in rate limit

- A fixed-window counter per `(address, minute)` with a small in-process map plus a database fallback when the instance is cold. Six failures in a minute refuse the attempt with `RATE_LIMITED`; the counter expires with the window.

## NFR2.4 — Secret encryption

- Envelope encryption: a 32-byte data key from the environment, AES-256-GCM per record with a fresh 12-byte IV, the AAD binds `projectId + kind + keyVersion`. Rotation writes `keyVersion + 1` and re-encrypts on read.
- Decryption returns a `SecretValue` wrapper whose `toString`/`toJSON` throw; only `use(fn)` exposes the plaintext to one callback. This is how the "lives only inside the calling function" rule becomes mechanical (BR1.8).

## NFR2.5 — Tenancy isolation

- One guard function builds every query; it takes `projectId` as a branded type and appends `where projectId = $1` itself. A repository method cannot be written without calling it — a lint rule rejects raw query builders outside `db/`.
- Isolation test runs every repository method against two projects and asserts no row crosses.

## NFR2.6 — Boundary validation

- Zod schemas at each route and each command; `.strict()` so unknown fields are rejected, not ignored. A validation failure returns 400 with field names and no values.

## NFR2.7 — Transport and cookies

- HTTPS enforced by the host; the app refuses to start with `NODE_ENV=production` unless the cookie flags are secure. `SameSite=Lax` plus an origin check on mutations covers CSRF.

## NFR2.8 — Rotation

- The settings flow writes a new secret and deletes the old ciphertext in one transaction. The provider token and payment key use the same path; no redeploy is needed because the data key is environment-held, not code-held.
