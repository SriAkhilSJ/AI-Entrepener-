# Unit Test Instructions — u2-runtime

Test-after, per the Testing Contract. The Ledger is the unit's core: it gets a test per rule and per failure mode, not a sample.

## Stack

| Tool | For |
|---|---|
| Vitest | unit and integration against a real in-process database |
| `tests/fixtures/u2.ts` | deterministic owner, projects, caps and provider configs |

No browser tests: U2 ships no screen.

## How to run this unit's tests

```
npx vitest run tests/jobs tests/ledger tests/provider tests/media tests/reconcile
```

## What must be tested

- **Reserve** (`tests/ledger`): both rows or neither; portfolio-full-with-day-room is `CAP_REACHED`; first reserve of a new day; idempotent on `operationRef`.
- **Settle**: replay books nothing and returns the first result; actual above the reservation books the actual and pauses; `HARD_LIMIT_BREACH` above 1.5×.
- **Expiry**: the hold returns once; a late settle adds only the spend; `reserved` never goes negative.
- **Concurrency**: 50 parallel reserves never exceed the ₹10/day or ₹500 lifetime.
- **Over-cap**: one authorization, one operation, consumed once.
- **Money exception**: an unreadable cost opens one and blocks new reserves; resolving books the actual.
- **Provider**: no lower-scoring provider is ever chosen; cold start follows the order; failed calls are typed; no key in a log.
- **Jobs**: one worker per job; three attempts; no retry on a permanent error.
- **Media**: another project's media is `NotFound`; a link expires at 7 days or 5 downloads.

## Coverage

The 80% floor is measured on the full suite by the checkpoint command, not on this unit's subset.
