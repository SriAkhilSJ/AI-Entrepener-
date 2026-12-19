# NFR Requirements — Security (u1-loop-skeleton)

## Sources

- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [rules] `construction/u1-loop-skeleton/functional-design/rules.md` (BR1.1–BR1.4)
- [requirements] `inception/requirements-analysis/requirements.md` (NFR1, NFR4, FR1.5, FR4.3, FR5.3)
- [components] `inception/domain-design/components.md` (Foundation, Runtime, Console)
- [contracts] `inception/contract-design/contract-summary.md`

## Security requirements

U1 introduces **no new security surface**. It exercises existing boundaries with stubbed external seams and reuses the approved security posture. All requirements below inherit their inception NFR IDs and append a sub-number.

| ID | Requirement | Source |
|---|---|---|
| NFR1.1 | Owner session verification and same-origin checks remain the boundary for owner-originated console writes; U1 adds no new console write route. | NFR1, FR1.5, AC1.5.7 |
| NFR1.2 | Provider webhooks authenticate by verified provider signature; scheduled ticks by dedicated scheduler credential; unauthenticated requests rejected; U1 stubs these boundaries deterministically and never bypasses them. | NFR1, FR5.3, AC1.5.8–AC1.5.9, AC8.1.5 |
| NFR1.3 | Secrets (model/Instagram/Razorpay/scheduler credentials) are never logged or returned in views; U1 fixtures contain no secrets and no token values. | NFR1, NFR4, AC1.3.2–AC1.3.3 |
| NFR1.4 | Unreadable cap/pause state is treated as paused (fail closed); no model spend or external action on ambiguity; U1 exercises this boundary through contract tests only. | NFR2, NFR4, AC5.4.4–AC5.4.6, AC8.2.3 |
| NFR1.5 | Permission modes govern internal, non-public actions only; public actions require individual owner approval; no automated DMs/public posting/selling; U1 exercises the permission check contract without changing semantics. | FR4.3, US4.2 |
| NFR1.6 | No new sign-up or second-owner-account path; single owner account preserved. | FR1.1, AC1.1.6 |
| NFR1.7 | Immediate permanent deletion of the stored Instagram token on disconnect/revocation remains owned by Foundation and triggered by InstagramChannel; U1 does not alter it. | AC1.5.3, NFR1 |

## Summary

Security posture is inherited unchanged. U1 adds no new attack surface, no new secrets, no new routes and no bypass of existing boundaries; it validates them through contract-shaped integration tests with stubbed seams.