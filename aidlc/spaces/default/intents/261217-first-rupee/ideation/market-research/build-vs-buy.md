# Build vs Buy vs Partner Assessment

Upstream: `aidlc/spaces/default/intents/261217-first-rupee/ideation/intent-capture/intent-statement.md`

## Evidence classification

- **Verified findings** (sourced): vendor prices, API rules and payment fees below are quoted from the cited pages accessed 2026-12-18.
- **Estimates:** none; no build-effort hours or cost projections were computed.
- **Assumptions:** that Instagram Login (no Facebook Page) remains available and sufficient for the owner's one professional account; that the model API can stay inside ₹500 lifetime and ₹10/day caps; no vendor trial or benchmark was run.
- **Recommendations:** Option A and the scoring table are the agent's recommendation for the owner to weigh; the owner did not confirm Q5/Q6 and left them to research.
- **Unknowns:** actual model-API consumption per post; Meta App Review outcome if Advanced access is ever needed; free-tier hosting limits over a full 30-day loop.

## Decision context

The milestone `261217-first-rupee` must run one Instagram business loop end-to-end and earn the first real rupee within the existing fences: owner approval for every public item, ₹500 lifetime cap and ₹10/day model spend cap, no paid ads, no paid services, no fabricated numbers or revenue, one owner, free hosting in version one (see `intent-statement.md`). The buyer-facing product is a low-priced own digital product (PDF guide or template) in the Hindi/Hinglish Instagram niche.

## Options evaluated

### Option A — Build the core loop; use free or usage-based commodity services (recommended)

- **Build:** the orchestration loop itself — research of demand/competitors/gaps, offer and price choice, content creation and self-evaluation (captions, images, carousels, reels), owner approval queue, publishing orchestration, measurement (reach, saves, clicks, sales), one evidence-based change proposal, a playbook of what was learned, and the permission model (No Permission / Ask Every Time / Allow Once / Allow Automatically).
- **Use/buy commodity services:**
  - Meta Instagram Platform API (free): publishing to an Instagram professional account via Instagram Login with `instagram_business_basic` and `instagram_business_content_publish`; no Facebook Page required on that route. Source: Meta for Developers, *Content Publishing*, https://developers.facebook.com/docs/instagram-platform/content-publishing
  - Model provider API within the ₹500 lifetime / ₹10 per day caps (usage-based, not a subscription).
  - Payments: Razorpay payment links/checkout at 2% + 18% GST per successful domestic transaction, no setup fee or AMC. Source: Razorpay pricing, https://razorpay.com/pricing
  - Hosting: free tier (Vercel/Render free) per the project rules.
  - Design assets: Canva free (optional) or local/programmatic rendering.
- **Strengths:** the loop is the differentiator — no competitor found offers a Hinglish-first, owner-approved, evidence-driven AI loop (see `competitive-analysis.md`); fits the cost fences because there is no recurring subscription; keeps control of permissions and approvals.
- **Risks and mitigations:** Meta API access level (Standard access is enough for accounts in the app's own team, which fits the one-owner version one); publishing limits (check `content_publishing_limit`); DPDP compliance (minimal data, consent notice, retention plan); model cost capped by the ₹10/day and ₹500 lifetime fences.

### Option B — Partner/integrate only (thin wrapper)

- Integrate a payment provider's payment links (Razorpay 2% + GST) and Meta Graph API for publishing, building only the UI and content prompts.
- **Strengths:** fastest to a first post; smallest build.
- **Weaknesses:** does not deliver the intended AI-managed business loop (research, offer, measurement, evidence-based change, playbook); still requires orchestration; offers little differentiation from a generic scheduler.

### Option C — Buy an off-the-shelf AI social/content tool

- **Predis.ai:** Core $19/month billed yearly (1,300 credits, 1 brand, 10 channels, **no auto-posting**); Rise $40/month billed yearly (auto-posting, up to 4 brands). Source: https://predis.ai/pricing/
- **Hootsuite:** Essentials $69/user/month billed annually; Standard $99/user/month billed annually. Source: https://hootsuite.com/pricing
- **Buffer:** free plan for 3 channels; Essentials $5/channel/month billed yearly.
- **Later:** Starter $18.75/month billed yearly (30 posts per profile/month, 5 AI credits).
- Source for Buffer/Later: https://saaspicks.org/blog/best-ai-tools-for-instagram-posts and https://www.designwithfocus.com/blog/best-ai-social-media-suites-software/
- **Strengths:** mature scheduling, content generation, analytics.
- **Weaknesses:** recurring USD subscriptions conflict with the no-recurring-fee and ₹100–500 one-time cost fences; generic global product, not Hinglish-first; no demand research → offer/pricing → owner-approval queue → publish → measure → pivot loop with the required permission model; auto-posting on the cheapest tiers is missing or limited.

## Scoring summary

| Criterion (weight) | Option A: build loop + commodity services | Option B: thin partner/integrate | Option C: buy SaaS |
|---|---|---|---|
| Fits ₹500 lifetime / ₹10/day / no recurring fees (high) | Yes | Yes | No (USD monthly subscriptions) |
| Delivers the intended AI-managed loop (high) | Yes | Partial | Partial/No |
| Hinglish-first niche fit (medium) | Yes | Yes | No |
| Time to first published post (medium) | Medium | Fast | Fast |
| Owner-approval and permission model (high) | Yes | Partial | No |
| Differentiation and playbook (medium) | Yes | Low | Low |

## Recommendation

**Choose Option A.** Build the core loop (research, offer/pricing, content creation and self-evaluation, owner approval queue, publishing, measurement, improvement proposal, playbook, permissions) and lean on free or usage-based commodity services: Meta Instagram Platform API (free, Instagram Login route), Razorpay per-transaction payments (2% + GST, no recurring fee), model provider API inside the ₹500 lifetime / ₹10/day caps, and free-tier hosting. Avoid any USD recurring SaaS subscription in version one. This also matches the buyer-side offer: a low-priced own PDF/template product, priced in the ₹99–₹149 band seen for Hinglish guides.

## Sources (accessed 2026-12-18)

- Meta for Developers, *Content Publishing* — https://developers.facebook.com/docs/instagram-platform/content-publishing
- Meta for Developers, *Instagram API with Instagram Login* — https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
- Razorpay pricing — https://razorpay.com/pricing
- Predis.ai pricing — https://predis.ai/pricing/
- Hootsuite pricing — https://hootsuite.com/pricing
- SaaS Picks, *AI Tools for Instagram Posts* (Dec 2026) — https://saaspicks.org/blog/best-ai-tools-for-instagram-posts
- DesignWithFocus, *Best AI Social Media Suites* (Dec 2026) — https://www.designwithfocus.com/blog/best-ai-social-media-suites-software/
- Superprofile, *Insta Grow Guide* (₹99) — https://superprofile.bio/vp/aikathekedaar-growth-playbook
- AIwithDPK, *AI-Powered Instagram Growth Ebook* (₹149) — https://aiwithdpk.com/
