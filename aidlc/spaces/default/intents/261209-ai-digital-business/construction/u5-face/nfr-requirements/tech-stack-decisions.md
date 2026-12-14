# Tech Stack Decisions — u5-face

| # | Decision | Choice | Free? | Why, and what was rejected |
|---|---|---|---|---|
| 1 | Rendering | **server components**, one data pass, no client data fetching | yes | four reads, one response, nothing to hydrate. Rejected: a client-side dashboard (a spinner and two round trips) |
| 2 | Charts | **none** — numbers, a small table, and one inline SVG bar per funnel gate | yes | a chart library is 50–80 KB for something five people read. Rejected: Recharts, Chart.js |
| 3 | Styling | the hand-written tokens from u1's `tokens.css` | yes | already the design system; a dashboard is not the place to introduce a second one |
| 4 | Embeds | **imported components**, not iframes | yes | one implementation of the Weekly read and the Sales screen; no double authorisation, no layout drift |
| 5 | Export | **streamed JSON**, generated per request | yes | unbounded by date, no storage, no job. Rejected: a nightly export job (a cron for a download) |
| 6 | Freshness | read from stored facts; refresh reach **after** the response | yes | the 3 s budget outranks freshness by one minute |

## What this unit deliberately does not decide

Nothing new: no service, no key, no dependency. It reads what four other units already wrote.
