# Monitoring Design — U8 Console

Derived from `nfr-design/performance-design.md`, `security-design.md`, `logical-components.md`, `functional-design/functional-spec.md`, and C14/C16.

## Metrics & KPIs

| Metric | Source | Threshold | Why it matters |
|---|---|---|---|
| Portfolio warm load p95 | Production/free-host timing script (`[data-testid="portfolio-ready"]`, 20 samples after 3 warm-ups, 1280×800) | > 2000 ms (NFR41.1) | NFR2 regression, slow owning-unit read or bundle bloat |
| Per-route shell latency p95 | Same protocol on `/console`, `/approvals`, `/projects/[id]`, `/studio`, `/brain`, `/settings` to `console-shell-ready` | > 2000 ms warm (NFR41.2) | server render/read waterfall regression |
| Cold-start portfolio time | Stopped Render free service first request | reported separately, not part of warm p95 | free-tier cold start visibility |
| Async visible-status lag | Playwright/Vitest async action tests with fake timers/stubbed jobs | > 5 s to in-progress or > 60 s to terminal status (NFR41.3) | frozen UI or missing polling/feedback |
| BFF mutation latency p95 | console BFF timing/logs | > 2 s local excluding provider/job execution (NFR41.4) | guard/DB/command regression |
| Console First Load JS gzip | `scripts/console-budget.mjs` after `npm run build` | > 180 KB gzip or non-zero exit (NFR41.5) | accidental chart/font/state dependency bloat |
| External request count | Playwright request interception on every console screen | any non-same-origin request (fonts, charts, analytics, images) | privacy, NFR41.5/42.6, CSP safety |
| Axe violations | Playwright axe scan per console screen | any violation (wcag2a/aa/21a/21aa) (NFR41.6) | accessibility regression |
| Target-size failures | `getBoundingClientRect` on `[data-testid="primary-touch-control"]`/`icon-button` | primary <44px or icon <36px (NFR41.6) | touch usability |
| BFF refusal rates by code | closed log fields `{route,action,projectId?,errorCode}` | bursts of 401/403/400/404 or unit errors | auth/CSRF/ownership/middleware/unit regression |
| Read-section failures | section error state / logs | any section `{ok:false}` spike | owning-unit outage or broken query port |
| Build/CI failures | CI result (`npm run ci`, coverage, budget, e2e) | any non-zero | integration/coverage/Playwright gate health |

## Alerts

| Alert | Condition | Severity | Routes to |
|---|---|---|---|
| Console performance/cold-start regression | portfolio warm p95 > 2 s or any route shell p95 > 2 s warm, or release bundle over budget | High | CI/release blocker + Render logs/`npm run ops -- status`; owner review |
| Accessibility gate failure | axe violation or target-size/keyboard/focus/reduced-motion test failure | High | Bolt 8 Playwright gate/CI block; owner/engineering review |
| Security boundary failure | 401/403/400/404 precedence test failure, cross-origin console write accepted, secret/PII found in DOM/props/storage/log/screenshot, unsafe link scheme rendered as href | High (security) | CI/security stop; U1 audit page for refusal logs; owner review |
| Unit read/write errors | spike in section failures or BFF mapped refusals (5xx/DB unavailable/owning-unit coded errors) | Medium/High | `npm run ops -- status` + U8 console banners; check owning unit/shared Postgres |
| External request leaked | Playwright detects any third-party request, font/chart/analytics package chunk | High | CI block; remove dependency/asset before deploy |
| Bundle budget exceeded | `scripts/console-budget.mjs` exit non-zero | Medium | CI block; reduce console JS, never raise budget silently |
| Legacy regression | existing e2e (`screens`, `dashboard*`, `queue`, etc.) or legacy API tests fail | High | CI block; restore backward-compatible signin/middleware behavior |

## SLIs / SLOs

| SLI | SLO target | Measurement window |
|---|---|---|
| Console availability/status | every console screen visible shell/status within 2 s warm p95; async actions visible in-progress <=5 s and terminal <=60 s | 7-day rolling on free host (warm; cold reported separately) |
| Portfolio performance | 4-project seeded portfolio warm p95 < 2 s | release/production timing protocol (20 samples) |
| Approval/decision safety | 0 approvals applied to wrong/stale version; 0 self-approvals/Authorization mints by U8; edit returns item Waiting | continuous tests |
| Financial/quality safety | 0 over-cap spend without owner confirmation; 0 silent provider downgrade; 100% pre-op panel shows 5 fields; Cancel 0 spend; stale refusal 0 provider calls; refund states visible | continuous |
| Security/privacy | 100% unauthenticated/foreign/CSRF/bad-input requests refused in 401→403→400→404 order before unit work; 0 secret/PII in DOM/props/storage/log/screenshot; 0 external requests; 0 unsafe href schemes executed | continuous |
| Accessibility/responsive | 0 axe violations on every console screen; keyboard path/focus trap/Escape/return passed; reduced-motion/200% zoom/breakpoints/target size passed | every CI run / Bolt 8 gate |
| Legacy compatibility | existing Playwright/Vitest suites stay green; direct `/signin` still lands `/queue`; retired modules untouched | every CI run |

## Logs & Tracing

- Server-side console BFF logs closed fields only: `{ route, action, projectId?, errorCode }` on refusal/failure; no request bodies, tokens, owner answers, customer PII, raw unit payloads or stack traces in log fields; user-facing errors plain sentences from `console/errors.ts`.
- Browser console/network: no application PII/secrets logged; Playwright asserts no token/secret/PII in DOM, storage, console logs, screenshots; request interception asserts same-origin only.
- No new tracing backend needed on free tier; render timing uses Performance Navigation Timing in measurement script; existing U1/U2/U5/U6/U7 unit logs/audit remain their owners' closed shapes; console logs do not alter their events.
- Screenshots/traces from Playwright are failure artifacts under `test-results/` only (development/CI), not public; tests assert planted fake secrets/PII absent from DOM/screenshots.
- C16 `/api/health` and `/api/ready` unchanged and generic; no console project data/status exposed there; U8 does not add project health data.

## Verification

- Timing script runs the NFR41.1/41.2 protocol; Vitest/Playwright async tests cover NFR41.3/41.4/41.8; `scripts/console-budget.mjs` enforces NFR41.5; accessibility/responsive specs cover NFR41.6; section-error tests cover NFR41.7.
- Security tests cover 401→403→400→404 order (including middleware integration), token clearing both carriers, secret/PII absence, link scheme allowlist, approval/cap/refund/pre-op/provider safeguards, sign-in next allowlist, no external requests.
- Existing coverage floor lines/statements/functions 80%, branches 75% and `npm run ci` green; existing legacy e2e stays green.
