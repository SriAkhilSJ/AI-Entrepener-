# Security Test Instructions — AI Entrepreneur v1

Security requirements come from every unit's `nfr-requirements/security-requirements.md`, `nfr-design/security-design.md`, and U8/U9 NFR42/45–48/49 artifacts. This file names the standing guards and the owner checks before real use.

## 1. Standing guards (automated, CI)

| Never | Standing test / check | Additional guard |
|---|---|---|
| No live provider call in tests/CI | `npm run test:shop:no-live` (`tests/shop/provider.test.ts`, 21 tests): live Razorpay client refuses unless `RAZORPAY_LIVE=1`, stub base URL allowed; U2/U5 live Instagram client refuses unless `INSTAGRAM_LIVE=1`; U3 live model host refuses unless `MODEL_LIVE=1` | `.github/workflows/ci.yml` step refuses `RAZORPAY_LIVE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`; `playwright.config.ts` pins `INSTAGRAM_LIVE=0`, `MODEL_LIVE=0`, `RAZORPAY_LIVE=0` |
| A secret reaches a log, response, DOM, bundle, screenshot or export | `tests/security/no-secrets.test.ts` (planted token-shaped strings absent), unit leak/redaction tests, `tests/console/security-scan.test.ts`, `tests/console/view-builders.test.ts`, `tests/face/export.test.ts` (planted ciphertext absent; excluded credential tables), `tests/ops/log-shape.test.ts`, `tests/api/u8-console-nfr.test.ts`, `tests/e2e/console-accessibility.spec.ts` | Playwright console tests assert same-origin only, no external fonts/scripts, no secret in DOM/storage; export allowlist in `src/foundation/face/export.ts`; redacting logger in `src/shared/logger.ts` |
| A forged/invalid payment webhook is accepted or writes a sale | `tests/shop/webhook.test.ts` (bad/missing signature -> 401, writes nothing), `tests/commerce/webhook.test.ts`, `tests/api/u6-webhook.test.ts`, `tests/api/webhook-route.test.ts` | signature verification before state changes; unique provider payment/refund id idempotence; test-mode stubs only |
| SSRF / fetch to a private or untrusted URL | `tests/voice/ssrf.test.ts`, `tests/mind/sources.test.ts`, `tests/voice/connection.test.ts`, `tests/content/nfr-verification.test.ts` | URL allowlist, redirect/private-IP refusal, image reachability restricted to configured public bucket; affiliate links never fetched |
| Unapproved public action (publish, DM, sell) | `tests/voice/publish.test.ts` (stale edit, paused, disconnected, no buy link, changed caption/hashtags each sends nothing), `tests/content/review.test.ts`, `tests/content/authorization.test.ts`, `tests/console/*` BFF spy tests, `tests/e2e/console-approvals.spec.ts` | exact version+contentHash+tuple binding, single-use authorization, owner approval gate; public actions remain owner-only in every autonomy mode |
| Other-owner/foreign-project access or direct U8 table write | `tests/project/repo.test.ts`, unit isolation tests, `tests/api/u8-console*.test.ts`, `tests/console/security-scan.test.ts`, `tests/e2e/console-portfolio.spec.ts` | U1 ownership checks on every BFF mutation; no U8/U9 direct business-table writes; U9 audit append only via U1 C2 |
| Console mutation without session/CSRF/validation/ownership | `tests/api/u8-console.test.ts`, `tests/api/u8-console-middleware.test.ts`, `tests/e2e/console-settings.spec.ts`, `tests/e2e/console-portfolio.spec.ts` | exact precedence: owner session 401 -> same-origin CSRF 403 -> Zod 400 -> ownership 404 -> owning-unit command |
| Backup plaintext/wrong key/corrupted artifact/unauthorized restore | `tests/ops/crypto.test.ts` (AES-256-GCM, wrong key/tampered envelope/manifest refused), `tests/ops/storage.test.ts` (retention/quota/private artifacts/put-if-absent), `tests/ops/restore.test.ts` (unauthorized/non-owner zero business change + exactly one failure audit; checksum/key/auth/decrypt before DB write; session clearing; append-only audit; rollback), `tests/ops/backup.test.ts` (snapshot caps/atomic write/no partial artifact/alert/audit failure), `tests/ops/drill.test.ts` (production target refused, isolated ephemeral restore, integrity checks), `tests/ops/backup-watch.test.ts` | owner-only local `scripts/ops-restore.mjs`; no restore HTTP route/workflow; drill never consults `RESTORE_ALLOW_PRODUCTION`; secrets never in artifacts/manifests/issues/logs |
| Readiness/health leaks internals or hangs | `tests/api/ready.test.ts` (exact C16 body, 200/503, no internal detail), `tests/api/health.test.ts` (frozen four-key body, untouched), `tests/api/health-timeout.test.ts` (10 s hard timeout returns frozen 503 body) | both routes unauthenticated by design but closed shapes only; closed `ops.ready_failed` logs; `/api/ready` added to `PUBLIC_API` only in `src/middleware.ts` |
| Console UI security-state/accessibility failures | `tests/e2e/console-accessibility.spec.ts` (axe zero violations, focus trap/Escape/focus return, 44px primary controls, 200% zoom, reduced motion, same-origin), `tests/console/components.test.ts` | no `dangerouslySetInnerHTML`, safe link validation, destructive actions require confirmation |

## 2. Commands

```bash
npm run test:shop:no-live
npx vitest run tests/security tests/voice/ssrf.test.ts tests/voice/connection.test.ts tests/shop/webhook.test.ts tests/mind/sources.test.ts tests/ops tests/console/security-scan.test.ts tests/api/u8-console.test.ts tests/api/ready.test.ts tests/api/health.test.ts tests/api/health-timeout.test.ts
npm run test:e2e
npm run ci
```

Run `npm run ci` for the full security regression; the targeted commands are for diagnosis only.

## 3. Owner checks before going live

1. `git check-ignore -v .env .env.local` names the ignore rules; `git grep -nE 'EAA[A-Za-z0-9]{20,}|rzp_live_|key_live|sk-[A-Za-z0-9]{20,}'` returns nothing in tracked files.
2. Instagram token is pasted only in `/connection` (or console settings); inspect the row: `token_ciphertext`/token columns are ciphertext, expiry set; no token in DOM/localStorage/sessionStorage/history/logs.
3. Public image/product bucket does not allow listing; a sixth download-link open is refused per policy; webhook endpoint rejects bad signatures with 401.
4. GitHub/Render secrets configured per `docs/ops-runbook.md`: `DATABASE_URL`, `BACKUP_ENCRYPTION_KEY` (64 hex or base64 32 bytes) + version/rotation keys if rotating, `APP_ORIGIN`; `RESTORE_OWNER_TOKEN`/hash stay local only; no secrets in workflow files, artifacts, manifests, issues or logs.
5. Run `ops-backup.yml` and `ops-drill.yml` once; verify artifact is `.enc` + safe manifest only, retention/quota math, deduped issue alerts, drill isolated and production-refused; smoke `/api/health` exact four keys and `/api/ready` C16 shape; `/api/console/*` unauthenticated 401/foreign-origin 403; rollback plan is redeploy of the previous Render build.
6. Configure free external uptime/cron monitor for `/api/health` and `/api/ready` (<=10 min, 10 s timeout); no GitHub Actions monitor schedule.

## 4. Accepted risks (recorded, not silently ignored)

| Risk | Accepted because | Watch for |
|---|---|---|
| Shared download link works a limited number of times in a window | a paying customer who cannot download is worse than a link leaking once | a link posted publicly; adjust policy if abuse appears |
| One owner password protects v1 | one owner account, version one; no multi-user tenancy required | second user request; MFA out of v1 scope |
| Payment provider holds card data | provider compliance, not ours; never store card fields | any card field/secret entering logs or DB |
| Long-lived Instagram token has broad account power | free, review-free path in v1; encryption at rest + no logs reduce exposure | token rotation/revocation procedure; Meta review if scopes change |
| Live provider behavior not exercised in CI | prevents spending money/posting publicly on every push | owner manual live checklist in `integration-test-instructions.md` §4 |
