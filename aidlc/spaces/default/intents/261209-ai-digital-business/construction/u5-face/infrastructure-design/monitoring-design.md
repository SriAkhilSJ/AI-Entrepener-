# Monitoring Design — u5-face

The dashboard *is* the monitoring surface. What this unit adds is the honesty of its own signals.

## 1. Signals

| ID | Signal | Source | Threshold | Owner sees |
|---|---|---|---|---|
| M1 | the page renders | server log: render ms | over 3 s | nothing — measured in CI, not on the page |
| M2 | a read fails | the route | any | one banner naming the database |
| M3 | an embed fails | the embed's boundary | any | that block says "this part didn't load" and the rest stands |
| M4 | the export completes | export log | any | "exported N records" |
| M5 | a run triggered from the dashboard | u3's run record | any | one sentence, in the run's own words |

## 2. What is not logged

No per-request render log (one a minute, nothing to learn), no page-view analytics, no client telemetry. The owner's usage is their business.

## 3. What the owner reads

| Where | What |
|---|---|
| the banner | anything broken, now |
| the money block | whether the week is working |
| Activity | what actually happened, line by line |

Nothing here duplicates u1's banners: this unit renders them, it does not invent its own.
