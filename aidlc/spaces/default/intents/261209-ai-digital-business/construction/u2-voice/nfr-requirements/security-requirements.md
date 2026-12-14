# Security Requirements — u2-voice

This unit holds the one thing that can post as the owner: an Instagram access token. Everything here follows from that, and continues u1's S1–S16 numbering where the requirement is shared rather than new.

| ID | Requirement | Why | How it is checked |
|---|---|---|---|
| S17 | The access token is encrypted at rest with AES-256-GCM, a key from the environment, and a random nonce per write | a database dump, a backup, or a support screenshot must not contain a working token | unit test: the stored value does not contain the token; decryption fails with a wrong key |
| S18 | The token is decrypted only inside the publish and read handlers and the once-daily connection check, in memory, for the duration of one call | the smallest possible window of exposure | code review plus a test that no other module imports the decrypt function |
| S19 | The token never appears in a log, an activity line, an error message, an API response, or a screen | the owner's account is the asset | the redaction test asserts a fixed marker; a full-run log grep asserts the token string is absent |
| S20 | The token is never placed in a URL or a query string | URLs are logged by proxies and browsers | review of every platform call: `Authorization` header only |
| S25 | The image reachability check only ever fetches the configured public bucket host, **refusing redirects and refusing any resolved address that is private, loopback or link-local** | a URL from a draft must not become a server-side request to an internal address (SSRF) | test: a draft whose image URL points at `localhost`, an internal IP, or a public host that redirects there is refused before any request is followed |
| S21 | The connection API is owner-only: `GET`, `POST` and `DELETE /api/connection` all require a minted owner session | u1's S6 boundary; there is no unauthenticated path to a credential | route test: each verb without a session is 401 |
| S22 | A pasted token is verified before it is stored, and a token that fails verification is discarded | never store a credential that does not work, and never echo it back | handler test with a rejected token: nothing written, one plain sentence |
| S23 | Disconnect destroys the ciphertext and the expiry, and cannot be undone without a fresh token | a "disconnect" that leaves the secret readable is a lie | disconnect test asserts both columns are empty |
| S24 | Public image URLs use at least 128 bits of randomness in the object name and cannot be listed | Instagram must fetch the image; nobody else should be able to enumerate the bucket | bucket policy check plus a test that the name is generated from a CSPRNG |
| S25 | The image reachability check only ever fetches the configured public bucket host | a URL from a draft must not become a server-side request to an internal address (SSRF) | test: a draft whose image URL points at `localhost` or an internal IP is refused before any request |
| S26 | A 401 from the platform transitions the connection to `needs_reauthorisation` and raises the banner; it is never retried with the same token | retrying a dead credential locks the account out | handler test with a 401 response |
| S27 | The platform's own error text is shown to the owner, trimmed of anything that looks like a token or a URL query | the owner needs the platform's reason; the platform's secrets are not the owner's business | review of the error mapping plus a test with a token-shaped string in the response |
| S28 | Webhook-free design: nothing in this unit accepts an inbound request from the platform | a public write endpoint is an attack surface this unit does not need | review: no route accepts platform traffic |
| S29 | The connection row is bound to the owner's workspace, not to a platform account id alone | a second account must never silently inherit the first account's items | schema check: `accountLinkId` scoped to the workspace |
| S30 | Rate limits on the connection endpoints: 5 attempts a minute per address, reusing u1's S3 counter | a token-paste form is a guessing surface | route test: sixth attempt in a minute is refused |

## Accepted risks, written down

| Risk | Why it is accepted | What would change the decision |
|---|---|---|
| A long-lived token has account-wide posting power | it is the only free, review-free path; short-lived tokens would need a refresh flow and a second secret to keep working | if Meta ships scoped publish-only tokens on the free tier |
| Anyone with the public image URL can fetch that one image | publishing requires a public URL; the name is unguessable and the object is a post image, not a file | if product files are ever served from the same bucket |
| No app review means no fine-grained permission screen | the owner is the only user, and they are the one pasting the token | if a second user is ever added |
