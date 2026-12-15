# Tech Stack Decisions — U6 Commerce

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| NFR34.1 | Payment provider behind C11 `PaymentClient` interface with production Razorpay adapter + stub seam; all checkout/refund calls use built-in fetch/AbortController 30 s timeout; tests never call live provider | paid SDK; live provider tests | NFR8/NFR11 stub seam; free tier; test isolation |
| NFR34.2 | Webhook signature verification with Node `crypto` HMAC-SHA256 timing-safe over raw body; provider secret in server env/U1 Vault, never logged; `/api/webhooks/payment` in same Next.js deployable | non-timing compare; separate webhook host | C12 exact handling; no extra service |
| NFR34.3 | Storage in same Postgres via Drizzle with additive U6 migration; tests on PGlite; scheduled checkout-expiry/refund reconciliation uses existing U2 job runner / tick | separate queue/DB | free tier, one deployable |
| NFR34.4 | Product files stored/read only via U2 MediaStore (C6) with deliveryLink 7 days/5 downloads; U6 never writes local files or public URLs | S3/own file server | project-scoped keys, deletion protection, free hosting |
| NFR34.5 | Reuse U4 approvalGate `authorize`/`consumeAuthorization` and reviewDesk `getReviewItem`/`getApproval`; U6 never mints refund authorization; C14 owner console `authorizeRefund` remains the only refund mint path | direct U4 table writes/duplicate gate | one authorization implementation; preserve approval binding |
| NFR34.6 | C7 `MetricsPort.recordFact` for clicks/sales/confirmed commissions; no new fact kinds; refund reversal visible via U6 Shop query port to U8/U7; U7 never reads U6 tables directly | new refund fact kind/invented totals | C7 contract shape and contract boundary |
| NFR34.7 | `/go/<token>` tokens minted with Node `crypto.randomBytes` (unguessable, unique), redirects 302 to validated absolute http/https URL; no PII/raw IP stored | sequential IDs/hash of URL | unguessable tracking links, privacy minimization |
| NFR34.8 | Commission CSV parsing in-repo (no paid parser service), 500-row chunks, deterministic dedupe; data export JSON/CSV in-repo; no paid service/recurring fee; overview v1 on free host | paid plugins/cron | budget constraint (₹100–500 one-time, free hosting v1) |

Constraints stand: no paid service or recurring fee; no live provider call in tests; one owner; customer data minimized.
