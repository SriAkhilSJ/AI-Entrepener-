# Logical Components — u5-face

```
src/foundation/face/
├── dashboard.ts       the four reads, in parallel, into one view model
├── export.ts          the streamed export, field-allowlisted
└── format.ts          ₹ from paise, dates in IST, one place

src/app/
├── page.tsx           the dashboard
├── settings/page.tsx  the export action
└── api/{run,export}/route.ts
```

| Part | Responsibility | Never |
|---|---|---|
| `dashboard` | four reads → one view model | computes a number |
| `export` | stream every record, allowlisted fields | writes a file server-side |
| `format` | ₹, dates, plurals | business logic |
| `page.tsx` | renders in reading order | holds state |

## How it plugs into the other units

| Direction | Contract | Call |
|---|---|---|
| u5 → u1 | C8 | `moneySummary`, `waitingCount` |
| u5 → u1 | C12 | today's chronicle entries |
| u5 → u1 | C14 | the reach snapshots, seven days |
| u5 → u3 | component | the Weekly read, imported |
| u5 → u4 | component | the Sales screen, imported |
| u5 → u3 | C10 | `run` with `trigger: manual` |

## Deliberate omissions

No entity, no migration, no service, no key. This unit is the only one in the project that adds nothing to the record — which is exactly why it can be trusted to report it.
