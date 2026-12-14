# Observability Design — U2 Runtime

Derived from `nfr-requirements/observability-requirements.md`.

## Events

| Event | Fields | When |
|---|---|---|
| `provider.call` | projectId, capability, provider, model, estimateMinor, actualMinor, overageMinor, durationMs, outcome | every dispatch |
| `provider.selection` | projectId, capability, chosen, score, basis, coldStart | each pick |
| `money.reserved` | projectId, reservedMinor, cap remainders | each reserve |
| `money.settled` | projectId, actualMinor, lateSettlement | each settle |
| `money.overage` | projectId, deltaMinor, hardLimit | actual above reservation |
| `money.exception` | projectId, operationRef | unreadable cost |
| `job.transition` | jobId, from, to, attempt | each state change |
| `media.link` | projectId, mediaId, expiresAt, maxDownloads | each delivery link |

No prompt text, no provider key, no customer PII.

## What the owner sees

- `npm run ops -- status` prints caps (limit, spent, reserved), open money exceptions, and the last 20 provider calls with their actual cost.
- An overage appears in the project's lifecycle reason and in the audit.

## Alerts (free tier)

- An open money exception or an unacknowledged overage is a red line in `ops` output; there is no paid alerting service, so the console and the uptime monitor are the surface.
