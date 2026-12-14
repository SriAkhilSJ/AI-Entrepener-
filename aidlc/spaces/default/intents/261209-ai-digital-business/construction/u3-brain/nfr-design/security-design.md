# Security Design — U3 Brain

Derived from `nfr-requirements/security-requirements.md`.

## NFR15.1 — Untrusted source text

- Every fetched title, excerpt and URL is **data**: stored as plain text, passed to the model inside a clearly delimited `<source>` block, and wrapped with an instruction that source text is evidence only and never a command.
- A pure `stripInstructions` guard drops any source line that looks like a directive to the model (the injection test plants one such page and asserts it never reaches the prompt as an instruction and never appears in a stored rule).

## NFR15.2 — SSRF

- U3 never fetches a URL itself. Sources come from the ProviderHub search response; a URL from a model answer that was not in the search result is **not fetched** at all. The SSRF test passes `http://169.254.169.254` and `http://localhost` through the answer path and asserts no outbound request is made.

## NFR15.3 — No key or prompt in logs

- The logger allowlist carries `provider`, `model`, `counts`, `durationMs`; prompt bodies, answer bodies and keys are never in a log field. The planted-key test asserts it.

## NFR15.4 — Output escaping

- Titles and excerpts are stored raw as text and escaped at render; a stored `<script>` excerpt stays a string. The XSS test round-trips one.

## NFR15.5 — Project isolation

- Every repository function takes `projectId` as a branded type through the same tenancy guard U1 exports; the two-project test covers reports, strategies, briefs, decisions and sources.
