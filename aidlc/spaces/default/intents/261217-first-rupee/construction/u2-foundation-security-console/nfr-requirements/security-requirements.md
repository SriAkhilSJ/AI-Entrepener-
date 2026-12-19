# NFR Requirements — Security (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [rules] `construction/u2-foundation-security-console/functional-design/rules.md` (BR2.1–BR2.14)
- [requirements] `inception/requirements-analysis/requirements.md` (NFR1, NFR2)
- [components] `inception/domain-design/components.md` (Foundation, Console)

## Security requirements

U2 is the security/permission core. It inherits existing security boundaries and adds permission-mode enforcement, token deletion, and middleware exemption.

| NFR ID | Requirement | Target | Verification |
|---|---|---|---|
| NFR1.1 | Owner session verification and same-origin checks remain the boundary for owner-originated console writes | Existing Foundation/Console boundary | Integration tests |
| NFR1.2 | Provider webhooks verify provider signatures; scheduler ticks verify dedicated scheduler credential; unauthenticated requests rejected | Existing auth boundary; no bypass | Integration tests |
| NFR1.3 | Secrets never logged/returned; U2 fixtures contain no secrets or token values | Redacting logger/audit | Code review + log scan |
| NFR1.4 | Unreadable cap/pause state treated as paused (fail closed); no model spend or external action on ambiguity | Runtime Ledger/PauseState read model | Unit tests |
| NFR1.5 | Permission modes internal-only; public actions require individual owner approval; no automated DMs/public posting/selling | Foundation permission subsystem | Integration tests |
| NFR1.6 | Single owner account; no sign-up/second-account path | Existing auth boundary | Integration tests |
| NFR1.7 | Immediate permanent deletion of stored Instagram token on disconnect/revocation owned by Foundation, triggered by InstagramChannel | ADR-011 | Integration tests |
| NFR1.8 | Permission requests expire after 24 hours if unanswered; expiry recorded in audit | Foundation permission subsystem | Unit tests |
| NFR1.9 | Allow Once grants consumed once or expire in 24h; Allow Automatically bounded to 30-day window | Foundation permission subsystem | Unit tests |
| NFR1.10 | V1 data inventory: only listed fields stored; no card/bank details; retention/erasure rules applied | Foundation/Commerce | Code review |
| NFR1.11 | Audit entries record actor, action, resource, timestamp, outcome without logging secrets/tokens | Foundation audit writer | Integration tests |
| NFR1.12 | Middleware PUBLIC_API exemption allows machine calls without Origin header for webhook and tick routes; owner console writes remain protected | Foundation middleware | Integration tests |
| NFR6.1 | Console screens meet WCAG 2.1 AA baseline: keyboard navigation, visible focus indicators, logical tab order, contrast 4.5:1 text / 3:1 controls, visible labels, status not by colour alone, plain-language errors, 44×44 px touch targets on mobile | Console components | Accessibility tests |
| NFR7.1 | Security review: edge auth boundaries (owner session + same-origin, provider signature, scheduler credential) verified and documented | Foundation security | Code review + integration tests |

## Summary

No new authentication, authorization, encryption or input-validation controls beyond what U2's functional design specifies. Security posture inherited from existing repo and extended with permission-mode enforcement, token deletion, and middleware exemption.