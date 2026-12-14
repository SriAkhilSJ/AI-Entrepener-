# Tech Stack Decisions — u3-mind

| # | Decision | Choice | Free? | Why, and what was rejected |
|---|---|---|---|---|
| 1 | Model access | **one provider behind a `ModelClient` interface**, one implementation per provider, chosen at deployment | paid per token, capped | the caps and the meter are u1's; the interface means switching provider is one file. Rejected: a local model (the app would need the owner's computer awake at 04:00) |
| 2 | Prompt construction | **server-side templates with the niche, the playbook and quoted comment text** | yes | explicit, reviewable, and the comment text is marked as data (S33). Rejected: letting the model choose its own instructions |
| 3 | Output parsing | **zod schemas per draft kind**, strict, unknown keys refused | yes | a malformed answer is a dropped draft, never a crash (S31, PF3) |
| 4 | Image rendering | **SVG template rendered to JPEG in-process** (product cover, headline, accent) | yes | no per-image cost (CO4 in u2), and 1080×1350 at under 2 MB |
| 5 | Playbook computation | **plain code over the week's facts**, no model | yes | a pattern's confidence must be arithmetic, not an opinion (BR4.4) |
| 6 | Analysis | **plain code for the numbers, the model for the sentence** | yes | the gate and its figures are computed; only the explanation is written |
| 7 | Scheduler | **u1's clock** — this unit registers `run` and `missed_run` | yes | one clock, as u2 does |
| 8 | Pause | **u1's `WorkspaceSettings.paused` through C18**, set only by the stop-loss rule: a computed counter over delivered sales, never model text and never a comment | yes | one pause that the tick obeys; the AI may set it, never clear it. A comment cannot switch the unit off, because no code path reads model output when deciding to pause |
| 9 | Source checking | **`fetch` against an allowlist, no redirects, 5 s timeout** | yes | a source must be checkable, not merely linked |

## Secrets

| Variable | What | Who sets it | When |
|---|---|---|---|
| `MODEL_API_KEY` | the provider's key | the owner, at deployment | deployment |
| `MODEL_ENDPOINT` | the provider's base URL, so a switch is config, not code | the owner | deployment |

## What this unit deliberately does not decide

The payment provider (u4), the dashboard's layout (u5), the Instagram token (u2). And it does not choose the model's *name* in code: the model id is a setting, because an upgrade should not need a deploy.
