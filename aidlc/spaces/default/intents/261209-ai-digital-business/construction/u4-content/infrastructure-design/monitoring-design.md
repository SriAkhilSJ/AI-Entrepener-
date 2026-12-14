# Monitoring Design — U4 Content

| Signal | Source | Threshold | Action |
|---|---|---|---|
| `content.render` failed ratio | structured log | > 20% in an hour | check renderer config; confirm local renderer available |
| render job duration | structured log / job row | > 120 s | free-tier regression; inspect render retries |
| `content.evaluate` passed ratio | structured log | < 50% over a day | quality rubric or provider drift; check content brief |
| `review.authorization_issued` without matching consumed within 15 m | authorization table | > 10 in an hour | caller not consuming; check U5/U6 integration |
| refusal codes APPROVAL_STALE / APPROVAL_SCOPE_MISMATCH | structured log | any | investigate stale approval or mismatched action |
| approval queue size / age | `review_item` | > 100 Waiting or oldest > 48 h | owner attention signal; UI badge |
| paused project held items | `review_item.held` | any while Paused | expected; verify no authorization issued |
| evaluation provider cost | U2 `provider.call` / Ledger | overage/paused | Ledger already pauses on overage; U4 logs costActualMinor |

Surfaces: structured logs, U1 audit page, existing `npm run ops -- status`; no new dashboard service.
