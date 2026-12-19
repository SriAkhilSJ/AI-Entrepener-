# Market Trends & Platform/Regulatory Signals

Upstream: `aidlc/spaces/default/intents/261217-first-rupee/ideation/intent-capture/intent-statement.md`

## Evidence classification

- **Verified findings** (sourced): the numbers, API rules, fees and regulatory dates below are quoted from the cited public pages accessed 2026-12-18; each bullet names its source.
- **Estimates:** none. Where third-party benchmark analyses are cited (engagement decline, share growth), they are labelled as that analyst's figures, not Meta-disclosed numbers.
- **Assumptions:** that Instagram's India user base and short-video direction continue in the same direction over the 30-day milestone window; that the owner will create an Instagram professional (Creator/Business) account; no live API call or legal review was performed.
- **Recommendations:** the "Implications for the 261217-first-rupee milestone" section is the agent's recommendation, not owner-confirmed.
- **Unknowns:** Meta API publishing limit conflict in Meta's own docs (100 vs 50 per rolling 24 hours — read live via `content_publishing_limit`); exact DPDP obligations for a one-owner tool before and after 13 May 2027; final API version and review requirements at build time.

## Platform trends

- **India is Instagram's largest market.** Meta's ad tools reported about **414 million** Instagram users in India in early 2025 (28.4% of the total population, 51.4% of internet users); reach grew 51.0 million (+14.0%) between January 2024 and January 2025. Source: DataReportal, *Digital 2025: India*, https://datareportal.com/reports/digital-2025-india
- **Short video is the default surface.** Instagram has **3 billion monthly active users** globally and is testing a **Reels-first experience in India** for a limited group of users. Source: Meta Newsroom (28 Sep 2025), https://about.fb.com/news/2025/09/in-india-instagram-debuts-a-reels-first-experience-for-its-mobile-app
- **Engagement is getting harder, not easier.** An analysis of 35M+ Instagram posts (Socialinsider 2026 benchmarks, summarised by Ylytic) reports a −24% year-on-year decline in platform-average engagement rate and +86% growth in average shares per post in H1 2025; the same summary puts India at 414M Instagram users. Source: Ylytic, *Instagram Benchmarks 2026*, https://www.ylytic.com/blog/blog-instagram-benchmarks-2026
- **AI content labelling exists in the publishing API.** Meta's Content Publishing API supports an `is_ai_generated` flag for AI content. Source: LotSocial, *Instagram API Publishing Limits and Requirements (2026)*, https://blog.lots.social/instagram-api-publishing-limits-and-requirements

## Platform publishing rules (Meta Graph API)

- **Only Instagram professional accounts can publish via API** (Business or Creator); personal accounts cannot. A switch from personal to Creator is free in the Instagram app. Sources: Meta for Developers, *Content Publishing*, https://developers.facebook.com/docs/instagram-platform/content-publishing; Status 200 Uploads, *Instagram API guide*, https://status200uploads.com/platforms/instagram/api-guide
- **Two login routes:** Instagram API with Instagram Login (host `graph.instagram.com`, Instagram User token, permissions `instagram_business_basic` and `instagram_business_content_publish`, no Facebook Page required) or Instagram API with Facebook Login for Business (host `graph.facebook.com`, Page token, permissions `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`, linked Facebook Page required). Sources: Meta for Developers, *Content Publishing*; Preflight.social, *Instagram Graph API publishing: limits and errors*, https://preflight.social/guides/instagram-graph-api-publishing
- **Media must be at a public URL** when publishing; images must be JPEG; a media container not published within 24 hours expires. Source: LotSocial, *Instagram API Publishing Limits and Requirements (2026)*, https://blog.lots.social/instagram-api-publishing-limits-and-requirements
- **Publishing rate limit:** Meta's docs state 100 API-published posts per account in a rolling 24 hours in one place and 50 in others; read the live value from `content_publishing_limit`; a carousel counts as one post. Source: Preflight.social, *Instagram Graph API publishing: limits and errors*, https://preflight.social/guides/instagram-graph-api-publishing
- **Access level:** Standard access works for accounts belonging to the app's own team; posting to other people's accounts requires Advanced access (Meta App Review, Business Verification, screencast). This fits a one-owner version-one account. Source: Status 200 Uploads, *Instagram API guide*, https://status200uploads.com/platforms/instagram/api-guide
- **Page Publishing Authorization (PPA)** can block publishing until completed for accounts connected to a Page. Source: Meta for Developers, *Content Publishing*, https://developers.facebook.com/docs/instagram-platform/content-publishing

## Payments in India

- **Razorpay standard domestic pricing:** 2% platform fee per successful transaction plus 18% GST on the fee, no setup fee, no annual maintenance charge, no refund fee; UPI standard is zero MDR but the 2% platform fee applies; settlement T+2 or instant settlement (settlement options vary by account). Source: Razorpay pricing, https://razorpay.com/pricing; Razorpay blog, *Razorpay Payment Gateway Pricing and Fees Explained* (13 Feb 2026), https://razorpay.com/blog/razorpay-payment-gateway-pricing-explained
- **UPI-first buyer behaviour** is reflected in the pricing notes: UPI is MDR-free by RBI policy and is a first-class payment instrument at Indian gateways. Source: Razorpay pricing notes, https://razorpay.com/pricing
- **Cost fence implication:** per-transaction fees are not recurring subscriptions, but at margin they matter for a ₹99–₹149 product; the ₹500 lifetime / ₹10 per day model caps remain the binding operator budget fences (see `intent-statement.md`).

## Regulatory signals (India)

- **DPDP Act 2023** is India's general digital personal data protection law (enacted 11 Aug 2023). **DPDP Rules 2025** were notified on 14 Nov 2025 (G.S.R. 846(E)) with phased commencement: Board/definitions rules from 13 Nov 2025, Consent Manager provisions from 13 Nov 2026, and the main obligations (notice, reasonable security safeguards, breach intimation, retention/erasure, rights) from **13 May 2027**. Sources: PIB, *Government notifies DPDP Rules* (14 Nov 2025), https://pib.gov.in/PressReleasePage.aspx?PRID=2190014; MeitY, *Digital Personal Data Protection Rules 2025*, https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa; Infofacility summary, https://www.infofacility.com/laws/dpdp-rules-2025
- **What the DPDP obligations cover:** consent and notice, purpose limitation, data minimisation, reasonable security safeguards (including encryption/masking of data, access control, access logs and monitoring, backups, and at least one year of retention of logs), breach intimation to affected people and the Board, and erasure when the purpose is served. Sources: PIB (14 Nov 2025); Cybersecurity Database summary of DPDP Rules 2025, https://www.cybersecuritydatabase.org/en/documents/in-digital-personal-data-protection-rules-2025
- **Practical implication for version one:** keep personal data to the owner's account and buyer payment/delivery records; state purpose, store minimal data, secure access, and prepare for the May 2027 obligations. The one-owner, one-Instagram-business scope keeps exposure small.

## Implications for the 261217-first-rupee milestone (recommendation)

- Use a **professional (Creator/Business) Instagram account** for the owner and the **Instagram Login** route (no Facebook Page needed) for publishing, with `instagram_business_content_publish`; keep everything within the API's limits and only publish items the owner approves.
- Design content around **reels/carousels and shares** (Reels-first India, share growth) while measuring reach, saves, clicks and sales.
- Use **Razorpay payment links/checkout** (2% + GST per successful transaction) with a public delivery page; treat fees as transaction costs, not subscriptions.
- Keep the DPDP timetable in view; collect only what the loop needs and document retention.

## Sources (accessed 2026-12-18)

- DataReportal, *Digital 2025: India* — https://datareportal.com/reports/digital-2025-india
- Meta Newsroom, Reels-first experience in India (28 Sep 2025) — https://about.fb.com/news/2025/09/in-india-instagram-debuts-a-reels-first-experience-for-its-mobile-app
- Meta for Developers, *Content Publishing* — https://developers.facebook.com/docs/instagram-platform/content-publishing
- Meta for Developers, *Instagram API with Facebook Login* — https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login
- Meta for Developers, *Instagram API with Instagram Login* — https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
- Preflight.social, *Instagram Graph API publishing: limits and errors* (8 Oct 2026) — https://preflight.social/guides/instagram-graph-api-publishing
- Status 200 Uploads, *Instagram API guide* — https://status200uploads.com/platforms/instagram/api-guide
- LotSocial, *Instagram API Publishing Limits and Requirements (2026)* — https://blog.lots.social/instagram-api-publishing-limits-and-requirements
- Ylytic, *Instagram Benchmarks 2026* — https://www.ylytic.com/blog/blog-instagram-benchmarks-2026
- Razorpay pricing — https://razorpay.com/pricing
- Razorpay blog, *Razorpay Payment Gateway Pricing and Fees Explained* (13 Feb 2026) — https://razorpay.com/blog/razorpay-payment-gateway-pricing-explained
- PIB, *Government notifies DPDP Rules* (14 Nov 2025) — https://pib.gov.in/PressReleasePage.aspx?PRID=2190014
- MeitY, *Digital Personal Data Protection Rules 2025* — https://www.meity.gov.in/documents/act-and-policies/digital-personal-data-protection-rules-2025-gDOxUjMtQWa
- Infofacility, *DPDP Rules 2025 full text and plain-English guide* — https://www.infofacility.com/laws/dpdp-rules-2025
- Cybersecurity Database, *Digital Personal Data Protection Rules 2025* — https://www.cybersecuritydatabase.org/en/documents/in-digital-personal-data-protection-rules-2025
