# Infrastructure Design — u1-foundation — Questions

## Sources

- [desc] Initial description: "Build an autonomous AI digital business: an AI-powered system that discovers profitable market opportunities, researches customer demand, finds product ideas, creates digital products such as PDFs, eBooks, templates and planners, markets them on Instagram, manages sales, processes orders and delivers the products to customers. Channel: Instagram. Budget: 100-500 rupees. The person approves before anything is sold."
- [scope] Workflow-selected scope: `mvp`.

## Q1. [Platform] Where should the app run, given the free tiers that permit selling?

- A. Render free web service — commercial use allowed, sleeps when idle, kept warm by the ticker
- B. A paid host (~$7/month) — always on, but a recurring charge the budget forbids
- C. My own computer, reachable through a tunnel
- D. Not sure — pick the one that keeps the budget at zero
- X. Other (please specify)

[Answer]: A. Render free web service.

## Q2. [Platform] How should the database be backed up, given the free tiers?

- A. A daily `pg_dump` to object storage, last 7 kept — costs about 30 Actions minutes a month
- B. No backup; the provider's restore window is enough
- C. Manual export whenever I remember
- D. Not sure — pick the one that can actually restore
- X. Other (please specify)

[Answer]: A. Daily `pg_dump` to object storage, last 7 kept.

## Owner's question — is Supabase free?

Yes: 500 MB database, free, with one caveat — **it pauses after 7 days of inactivity**. The 5-minute ticker touches the database constantly, so the pause never triggers. Its automated backups are a paid feature, which is exactly why Q2's dump is not optional.

Recorded as: **either free Postgres (Neon or Supabase)** works. The nightly dump makes the data independent of the provider choice, so this can be decided at provisioning time without changing any design above it.

## Consolidated Summary Confirmation

- **Host:** Render free, kept warm by the five-minute ticker.
- **Database:** a free Postgres — Neon or Supabase, chosen at provisioning, because the backup job makes the choice reversible.
- **Backup:** a daily `pg_dump` to object storage, last 7 kept. Without it, neither free tier can restore anything meaningful.
- **Everything else:** Cloudflare Worker for the clock, Cloudflare R2 for files, GitHub Actions for CI and the dump. No paid service.

- Looks correct
- Request changes

[Answer]: Looks correct
