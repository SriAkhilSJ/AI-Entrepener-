# NFR Design — Security (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/security-requirements.md` (NFR1.1–NFR1.11)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md` (Foundation, Console)
- [contracts] `inception/contract-design/contract-summary.md`

## Security design

U2 is the security/permission core. It introduces **no new security surface** beyond what the functional design specifies; it reuses and extends the existing security architecture.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR1.1 | Owner session verification and same-origin checks remain the boundary for owner-originated console writes | Existing Foundation/Console boundary |
| NFR1.2 | Provider webhooks verify provider signatures; scheduler ticks verify dedicated scheduler credential; unauthenticated requests rejected | Existing auth boundary; no bypass |
| NFR1.3 | Secrets never logged/returned; U2 fixtures contain no secrets or token values | Redacting logger/audit |
| NFR1.4 | Unreadable cap/pause state treated as paused (fail closed); no model spend or external action on ambiguity | Runtime Ledger/PauseState read model |
| NFR1.5 | Permission modes internal-only; public actions require individual owner approval; no automated DMs/public posting/selling | Foundation permission subsystem |
| NFR1.6 | Single owner account; no sign-up/second-account path | Existing auth boundary |
| NFR1.7 | Immediate permanent deletion of stored Instagram token on disconnect/revocation | ADR-011 |
| NFR1.8 | Permission requests expire after 24 hours if unanswered; expiry recorded in audit | Foundation permission subsystem |
| NFR1.9 | Allow Once grants consumed once or expire in 24h; Allow Automatically bounded to 30-day window | Foundation permission subsystem |
| NFR1.10 | V1 data inventory: only listed fields stored; no card/bank details; retention/erasure rules applied | Foundation/Commerce |
| NFR1.11 | Audit entries record actor, action, resource, timestamp, outcome without logging secrets/tokens | Foundation audit writer |

## Summary

No new authentication, authorization, encryption or input-validation controls beyond what U2's functional design specifies. Security posture inherited from existing repo and extended with permission-mode enforcement, token deletion, and middleware exemption. No new attack surface, routes, secrets or tokens.