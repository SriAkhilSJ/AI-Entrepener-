# Security Test Instructions

The four things that must never happen, and the test that stands in front of each.

## 1. The four

| Never | Standing test | Also checked by |
|---|---|---|
| a secret reaches a log | `tests/security/no-secrets.test.ts` — a token-shaped string is planted and must be absent | every unit's own redaction test |
| a secret reaches the export | `tests/face/export.test.ts` — a planted ciphertext is absent; the credential tables are excluded by name | the field allowlist in `export.ts` |
| a forged payment is believed | `tests/shop/webhook.test.ts` — forged and missing signatures are 401 and write nothing | the manual `curl` step |
| a draft's URL becomes an outbound request to somewhere private | `tests/voice/ssrf.test.ts`, `tests/mind/sources.test.ts` — localhost, private ranges and redirects all refused; an affiliate link is never fetched | the allowlist in configuration |

## 2. How to run them

```
npx vitest run tests/security tests/voice/ssrf.test.ts tests/voice/connection.test.ts tests/shop/webhook.test.ts tests/mind/sources.test.ts
```

## 3. The checks a person should make before going live

| Check | How |
|---|---|
| no secret in the repo | `git log -p --all \| Select-String -Pattern 'EAAUPr|key_live|rzp_live'` returns nothing |
| `.env*` is ignored | `git check-ignore -v .env.local` names the rule |
| the token is not in the database in the clear | open the connection row: `token_ciphertext` looks like ciphertext, and `token_expires_at` is set |
| the public bucket lists nothing | open the bucket root URL in a private window: no listing, a 403 |
| a download link stops working | the sixth open says it is used up |

## 4. Accepted risks, restated

| Risk | Accepted because | Watch for |
|---|---|---|
| a shared download link works five times in 72 hours | a customer who cannot download is worse than a link that leaks once | a link appearing on a public forum |
| one password protects everything | one user, version one | a second user arriving |
| the provider holds card data | it is their compliance, not ours | never store a card field |
