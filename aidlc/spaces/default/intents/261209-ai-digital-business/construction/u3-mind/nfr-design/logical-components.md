# Logical Components — u3-mind

```
src/foundation/mind/
├── registration.ts      registers run + missed_run with u1's clock
├── run.ts               the run: pause → budget → facts → angle → drafts → checks → queue
├── angle.ts             choosing the one thing to say, and its basis
├── drafts.ts            the model call, the schema, the drop rules
├── weekly.ts            the analysis: gates, one bottleneck, the change, the stop-loss
├── playbook.ts          entries computed from figures, never from opinion
├── stopLoss.ts          the counter, and the one allowed write (pause)
├── image.ts             SVG template → JPEG, stored, imageRef returned
└── model/
    ├── client.ts        the one interface, timeout, meter, no logging of bodies
    ├── prompt.ts        the fixed prompt shape
    └── shapes.ts        zod schemas per draft kind
```

| Part | Responsibility | Never |
|---|---|---|
| `run` | one attempt, start to record | calls the platform, publishes, or applies a plan change |
| `angle` | picks one basis and states it | invents a playbook entry |
| `drafts` | asks, parses, drops what fails | queues anything unchecked |
| `weekly` | numbers, one gate, the comparison | guesses a number it cannot compute |
| `playbook` | arithmetic over facts | asks the model what worked |
| `stopLoss` | counts weeks, calls pause | calls resume, or reads model text |
| `image` | renders from a brief | fetches or trusts a URL |
| `model/client` | one outbound call, metered | logs a body, or retries past the cap |

## How it plugs into u1

| Direction | Contract | Call |
|---|---|---|
| u1 → u3 | C10 | `registerJob('run', …)`, `registerJob('missed_run', …)` |
| u3 → u1 | C3 | `factsSince` |
| u3 → u1 | C4 | `enqueue` one draft, with reason, basis and imageRef |
| u3 → u1 | C8 | `usageSummary`, `waitingCount` |
| u3 → u1 | C15 | the approved plan change it must follow |
| u3 → u1 | C18 | `pause(reason)` — never `resume` |
| u3 → u1 | C22 | one usage fact per model call |

## Deliberate omissions

| Not here | Where |
|---|---|
| publishing | u2 |
| manufacturing the product | u4 |
| the dashboard | u5 |
| the queue's own state machine, the schedule, the guards | u1 |

The boundary test: no file in `mind/` may import a queue transition, a guardrail rule implementation (it calls the check through u1's registered port, not its internals), or the platform client.
