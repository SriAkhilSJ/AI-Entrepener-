# Security Design — U2 Runtime

Derived from `nfr-requirements/security-requirements.md`.

## NFR7.1 — Provider credentials

- The hub asks U1's `SecretStore` for the provider key per call and holds it in a local variable; it is never placed on the request object, the job payload or the response.
- **Credentials travel only in an `Authorization` header.** A key in a URL, a query string or a log line is a defect; the provider client refuses to build a request whose key is not in a header.
- The logger's allowlist drops any field not named; a planted-key test asserts the key cannot appear in any log line, error, stack trace or response.

## NFR7.2 — Failure scrubbing

- A provider error body is parsed for `code` and `message` only; the raw body is discarded before logging.
- Stack traces are never returned to a caller and never logged with request headers or bodies; a test feeds a body containing the key and the prompt and asserts neither appears in the log or the error object.

## NFR7.3 — Media isolation

- Every media read starts from `scope(projectId)`; the key is derived from the row, never from the caller's string. A delivery token carries `projectId` and `mediaId`, and a mismatch is `NotFound`.

## NFR7.4 — Delivery links

- Creating a grant first calls `requireOwnedProject` and then confirms the media row belongs to that project and kind; a mismatch is `NotFound` before a token exists.
- The token is an HMAC over `(projectId, mediaId, expiresAt, maxDownloads, nonce)` with the session secret. Expiry and the download count are checked on every read, and the count increments with a conditional update (`WHERE downloads < max_downloads AND expires_at > now()`), so two concurrent readers cannot both take the last download.

## NFR7.5 — Job payloads

- A job's payload is validated by a Zod schema per kind, `.strict()`. An unknown field is a refusal, not a warning.

## NFR7.6 — Provider egress

- The HTTP client has a per-capability host allowlist; a redirect to any other host is refused (`PROVIDER_HOST_NOT_ALLOWED`). The SSRF test covers `http://169.254.169.254` and a public redirect.
