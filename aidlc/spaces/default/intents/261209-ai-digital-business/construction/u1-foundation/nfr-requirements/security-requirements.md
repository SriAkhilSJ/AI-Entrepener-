# Security Requirements — U1 Foundation

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR2.1 | Password storage | argon2id with the OWASP-recommended parameters; no plaintext or reversible form anywhere | Hash format test and a code scan for plaintext comparison |
| NFR2.2 | Session lifetime | 30 days of inactivity in the requirement's terms: an idle session expires at 30 days; an explicit sign-out revokes immediately | Session-expiry test and revocation test |
| NFR2.3 | Sign-in rate limit | At most 5 failed attempts per minute per address; the 6th is refused | Rate-limit test |
| NFR2.4 | Secret encryption at rest | AES-256-GCM with a versioned key; ciphertext only in storage; decrypt in memory for one call | Round-trip test, ciphertext inspection, and a leak test asserting no secret in logs, errors, responses or audit |
| NFR2.5 | Tenancy isolation | Every project-scoped query filters by `projectId`; a cross-project read is impossible and tested (AT32) | Isolation test per repository method |
| NFR2.6 | Input validation at boundaries | Every command validates with a schema before touching storage; unknown fields rejected | Validation tests per command |
| NFR2.7 | Transport | HTTPS only in deployed environments; cookies `HttpOnly`, `Secure`, `SameSite=Lax` | Header test on the deployed app |
| NFR2.8 | Secret rotation | The Instagram token, payment key and provider key can be replaced without redeploy; old ciphertext removed | Rotation test in Bolt 5/6 settings flow |

The security target is the frozen FR11 group: no secret in a log or bundle, and one owner account.
