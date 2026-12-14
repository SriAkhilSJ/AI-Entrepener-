# Integration Test Instructions — the steps that need the real world

Everything that can be tested with a stub is tested. These are the steps that cannot be, each with the exact action and the exact thing to look for. Run them once, in this order, after `.env.local` is filled.

## 1. The app starts and is honest

```
npm run dev
```

| Look for | Where | Correct |
|---|---|---|
| the dashboard opens | `http://localhost:3000` | money block first, zeros, "nothing has happened yet" |
| sign-in works | `/signin` | the Owner email from `.env.local` |
| a missing secret is caught | remove `SESSION_SECRET`, restart | the app refuses to start with one sentence naming it |

## 2. The model provider (u3)

| Action | Correct | Wrong looks like |
|---|---|---|
| press **Run now** once | one sentence: "3 drafts waiting" or "nothing today — the reason is in Activity" | a 503, or a stack trace |
| open `/queue` | drafts with caption, hashtags, an image and a one-line reason | a draft with no image; a card with no reason |
| open Activity | one line for the run, naming what it made | silence |

This spends a fraction of a paisa. It is the first real money the system spends, and it is the only test that proves the model key works.

## 3. Instagram (u2)

Prerequisite: the Meta app and the long-lived token from the earlier setup.

| Action | Correct |
|---|---|
| paste the token in `/connection`, press Verify | state `Connected`, the handle shown, an expiry date |
| approve one item for two minutes' time, wait | it publishes; the activity line names it |
| look at the post on Instagram | the image is the one the AI made |
| disconnect, approve another item | it is **held**, "waiting for the Instagram connection", and nothing posts |
| reconnect, press **Post it now** | it publishes late, with one activity line |

## 4. Payments (u4)

Prerequisite: Razorpay in **test mode** (`RAZORPAY_LIVE` unset, `rzp_test_` keys).

| Action | Correct |
|---|---|
| approve a listing, let it manufacture | the product is ready, the buy link is recorded |
| open `/buy/<link>` from the queue's listing | the product, the price as text, one pay action |
| pay with a test card | the delivery page appears with a download link |
| download | the file arrives; the count goes to 1 |
| open the link a sixth time | "this link has been used five times" |
| send a forged webhook (`curl` with a bad signature) | 401; no sale appears |
| refund from the Razorpay dashboard | the sale leaves the total on `/sales` |
| remove a product file, buy again | **PAID, NOT DELIVERED** at the top of Sales; one tap delivers it |

## 5. The clock (u1 + the Worker)

| Action | Correct |
|---|---|
| wait for two ticks (10 minutes) | the heartbeat is current; no banner |
| stop the Worker | after 30 minutes, a banner says the scheduler hasn't run |
| resume it | the banner clears on the next tick |

## 6. What to do when one of these fails

Write down the step number and the sentence you saw. Every failure in this list has a named sentence in the code, so the sentence itself tells you which unit to look at — that is why the app never says "error".
