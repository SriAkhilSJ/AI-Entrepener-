# Observability Requirements — U2 Runtime

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR10.1 | Every provider call is recorded | `provider.call` with project, capability, provider, model, estimate, actual, overage, duration — no prompt text, no key | log-shape test |
| NFR10.2 | Quality evidence | `qualityEvidence` is stored with the call and returned to the caller | query test |
| NFR10.3 | Reservation anomalies | a reserve or settle slower than 500 ms logs a warning with the cap remainders | threshold test |
| NFR10.4 | Open money exceptions | an open exception is visible in `npm run ops -- status` and blocks new reservations | ops test |
| NFR10.5 | Overage visibility | an overage appears in the audit and the project's lifecycle reason | audit test |
| NFR10.6 | Reconciliation trace | each reconciled operation logs its outcome (settled, stayed released, exception) | reconciliation test |

Cost and quality are business signals, not infra metrics: they are recorded per call and read by U7's projection and the console.
