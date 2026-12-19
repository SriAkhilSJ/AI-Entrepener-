# NFR Design — Security (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/security-requirements.md` (NFR1.1–NFR1.7)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md` (Foundation, Console)
- [contracts] `inception/contract-design/contract-summary.md`

## Security design

U1 introduces **no new security surface**. It reuses the existing security architecture and exercises it through contract-shaped integration tests with stubbed seams.

| NFR ID | Design approach | Rationale |
|---|---|---|
| NFR1.1 | Owner session verification and same-origin checks remain the boundary for owner-originated console writes; U1 adds no new console write route. | Existing Foundation/Console boundary. |
| NFR1.2 | Provider webhooks verify provider signatures; scheduler ticks verify dedicated scheduler credential; unauthenticated requests rejected; U1 stubs these boundaries deterministically. | Existing auth boundary; no bypass. |
| NFR1.3 | Secrets never logged/returned; U1 fixtures contain no secrets or token values. | Redacting logger/audit. |
| NFR1.4 | Unreadable cap/pause state treated as paused (fail closed); no model spend or external action on ambiguity. | Runtime Ledger/PauseState read model. |
| NFR1.5 | Permission modes internal-only; public actions require individual owner approval; no automated DMs/public posting/selling. | Foundation permission subsystem. |
| NFR1.6 | Single owner account; no sign-up/second-account path. | Existing auth boundary. |
| NFR1.7 | Immediate permanent deletion of stored Instagram token on disconnect/revocation owned by Foundation, triggered by InstagramChannel. | ADR-011. |

## Summary

No new authentication, authorization, encryption or input-validation controls. Security posture inherited unchanged. No new attack surface, routes, secrets or tokens.