## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-11T22:40:42Z
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| - | - | - | No findings | No action required | Resolved |

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| manual read (no stage tool named) | no validation tool in the pass-list | Read the four named files directly; findings below rest on those reads |

### Summary

All three checks hold. `export.ts` `TABLES` now carries `products`, `publications` and `runs` with explicit field selects (27 tables, matching `EXPORT_FIELDS`), and `tests/face/export.test.ts` compares the file's table keys against its own hand-written `EXPECTED_TABLES` (plus a per-table round-trip case for the three previously missing), so an omission turns the suite red instead of shrinking both sides together. `dashboard.ts` gates `empty` on no money **and** no reach **and** no lines today **and** `isFreshInstall`, and `isFreshInstall` is a separate queue-item-plus-run probe that returns `false` on a read error rather than claiming an empty install, so a live install with drafts and no sales no longer sees "nothing has happened yet". `route.ts` applies `1` press per `60_000` ms on the `run:manual` bucket, and the in-flight lease check runs before the limiter, so pressing during a run in flight answers with the existing in-flight sentence and spends nothing. No new Major or Critical concerns.
