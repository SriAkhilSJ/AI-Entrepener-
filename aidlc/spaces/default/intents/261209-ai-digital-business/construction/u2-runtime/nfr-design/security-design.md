# Security Design — U2 Runtime

Derived from `nfr-requirements/security-requirements.md`.

## NFR7.1 — Provider credentials

- The hub asks U1's `SecretStore` for the provider key per call and holds it in a local variable; it is never placed on the request object, the job payload or the response.
- The logger's allowlist drops any field not named; a planted-key test asserts the key cannot appear in any log line.

## NFR7.2 — Failure scrubbing

- A provider error body is parsed for `code` and `message` only; the raw body is discarded before logging. A test feeds a body containing the key and the prompt and asserts neither is logged.

## NFR7.3 — Media isolation

- Every media read starts from `scope(projectId)`; the key is derived from the row, never from the caller's string. A delivery token carries `projectId` and `mediaId`, and a mismatch is `NotFound`.

## NFR7.4 — Delivery links

- The token is an HMAC over `(projectId, mediaId, expiresAt, maxDownloads, nonce)` with the session secret. Expiry and the download count are checked on every read; the count increments in the same transaction as the read.

## NFR7.5 — Job payloads

- A job's payload is validated by a Zod schema per kind, `.strict()`. An unknown field is a refusal, not a warning.

## NFR7.6 — Provider egress

- The HTTP client has a per-capability host allowlist; a redirect to any other host is refused (`PROVIDER_HOST_NOT_ALLOWED`). The SSRF test covers `http://169.254.169.254` and a public redirect.
