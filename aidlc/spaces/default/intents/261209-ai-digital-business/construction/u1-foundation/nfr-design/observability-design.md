# Observability Design — U1 Foundation

Derived from `nfr-requirements/observability-requirements.md`.

## NFR5.1 — Structured logs

- One `log(event, fields)` helper emits `{ ts, level, event, correlationId, projectId?, actor?, ...safe }`. Field names are an allowlist; anything not listed is dropped. A test feeds a `SecretValue` and asserts it cannot be serialised.

## NFR5.2 — Business audit

- The audit is the business log, not application logging: `activity_entry` rows answer "who changed what, when, and why". Application logs answer "what did the process do".

## NFR5.3 — Sign-in visibility

- `auth.succeeded` / `auth.failed` events carry the source address and the account id; the password and the hash never appear. A failure burst is visible in the audit and in the counters.

## NFR5.4 — Error surfacing

- The error mapper turns a thrown typed error into a response and one log event with the same code. A catch-all that swallows is rejected in review; the lint rule forbids an empty catch.

## NFR5.5 — Readiness

- U1 exports `checkStore(): { ok, latencyMs }`; U9's `/api/ready` calls it. U1 serves no health route of its own.

## What to watch first

1. `auth.failed` rate — an attack or a broken seeded credential.
2. `store.unavailable` — free-tier pause or pool exhaustion.
3. `secret.decrypt_failed` — a rotated key that did not reach every instance.
4. Audit write failures — they roll back the mutation, so they show up as refused changes, not silent gaps.
