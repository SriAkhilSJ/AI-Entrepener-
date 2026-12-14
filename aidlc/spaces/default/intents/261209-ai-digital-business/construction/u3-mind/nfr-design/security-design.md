# Security Design — u3-mind

The unit runs a model that writes public text. The design assumes the model can be wrong, can be steered by a comment, and can invent a link.

## 1. Where model output can go

| Destination | Allowed? | Control |
|---|---|---|
| a draft's text and hashtags | yes | parsed by schema, checked by C11 at the draft moment |
| an image brief | yes | rendered by our template; the model never provides an image or a URL |
| a reason sentence | yes | shown verbatim to the owner, plain-language rule applies |
| a source link | **conditionally** | parsed, host-checked against the allowlist, redirects refused (S37) |
| an affiliate URL | **conditionally, and never fetched** | it must parse as `https`, it is shown to the owner on the card before approval, and nothing in this unit ever requests it — the platform's own tooling resolves it, not us. A malformed or non-https URL drops the draft |
| a listing price | **no** | the price comes from a code ladder chosen by product kind (₹99 / ₹199 / ₹499), never from the model; a model-supplied price is discarded rather than shown |
| a price, an id, a queue state | **no** | those come from the database, never from the model |
| a tool call, a command, a URL to fetch | **no** | there is no code path from model text to an action |

## 2. Prompt construction

The prompt is assembled in code, in a fixed shape:

```
system:   role, the forbidden areas, the source rule, the output schema
data:     the niche, the playbook entries with their evidence, the last week's
          figures, and the comments — each comment quoted and labelled as data
task:     one angle, and the limits
```

Comment text is placed in a delimited block and named as untrusted data in the system line. That is a mitigation, not a guarantee, which is why the guardrail runs on the **output** (S34): an injection that gets through the prompt still has to produce a draft that passes R1–R7.

## 3. The source rule, end to end

```
model returns  { claim: "…", publisher: "Name", link: "https://…" }
code           parse link → require https → host on allowlist? → no redirects
               → resolve, refuse private/loopback/link-local → GET with 5s timeout
               → 2xx?  → store publisher + link, claim allowed
               → else  → drop the draft, record "no source" and the claim's first words
```

The allowlist is configuration, not code, so a publisher can be added without a deploy and without a model's opinion. A link **from a comment** is never fetched: comments arrive through C21 and are only ever read as text.

**An affiliate URL is a different case, and the design says so plainly:** the model may propose one, but this unit never fetches it — no `HEAD`, no redirect check, nothing. It is parsed for `https`, shown to the owner on the card, and resolved by the platform's own tooling if anything resolves it at all. That keeps the SSRF surface at exactly one fetcher (the source checker) instead of two.

**A listing's price never comes from the model.** It comes from a code ladder keyed by product kind, because a price is the owner's money and a hallucinated ₹3 is a real loss. The model's own price field is dropped from the schema rather than ignored at the call site, so it cannot creep back in.

## 4. The pause is arithmetic

The stop-loss decision reads exactly one thing: the count of delivered, non-refunded sales per week. No model output reaches it. A comment cannot switch the unit off, and neither can a prompt.

## 5. What is logged, and what never is

| Logged | Never logged |
|---|---|
| run id, state, counts, tokens, latency, error code | the prompt |
| refusal area (politics, missing source) | the refused text |
| allowlist refusal with the host | the full URL from a model |

The API key is server-only: the model client is imported by the run handler alone, and a CI check greps the browser bundle for the key's prefix.

## 6. Accepted risks

| Risk | Why accepted | What changes it |
|---|---|---|
| the model may be steered by a comment into a bad draft | the guardrail check is on the output and the owner reads every draft | if a draft could be published without the owner |
| the allowlist is a small set of publishers | a small set that works beats a large set that is scrapeable | when the owner wants a source added |
| a source can go stale after the draft is approved | the link is re-checked at queue time, and a dead source drops the draft before it reaches the owner | if a published post's source dies — that is the owner's call to edit |
