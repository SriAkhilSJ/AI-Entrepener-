# Security Requirements — u4-shop

This unit holds money and other people's personal data. Both are unforgiving.

| ID | Requirement | Why | How it is checked |
|---|---|---|---|
| S41 | Every webhook is verified by the provider's signature before anything is read from it | an unverified webhook is someone else's invoice | test with a forged signature: 401, nothing written |
| S42 | The download token is 128 bits, stored only as a hash, single-purpose | a shared link must not become a free shop | token test: wrong, expired, used-up |
| S43 | No card data is stored, ever — not in the database, not in a log, not in an error | PCI scope is the provider's, not ours | grep of schema and log output |
| S44 | The buyer reference is the provider's own id or a masked contact, never a full address or phone | minimum data | schema review + redaction test |
| S45 | The webhook secret and the provider key are server-only | a leaked key can create orders | bundle grep |
| S46 | The redirect target is always a stored value, never from the request | an open redirect is a phishing tool with your domain on it | test: `?url=` is ignored |
| S47 | The buy and download pages are public but rate-limited per address | a public endpoint is an attack surface | 6th request in a minute refused |
| S48 | The download serves from the private bucket with a short-lived internal signature | the buyer never sees a bucket URL, and the object stays private | test: response has no storage host in it |
| S49 | A refund or payment for an unknown product is recorded as an orphan with a sentence, never silently accepted | money that arrives unaccounted is money lost | orphan test |
| S50 | The owner's "deliver it now" requires an owner session and is audited | it hands a file over | 401 without a session, one activity line with it |

## Accepted risks

| Risk | Why accepted | What changes it |
|---|---|---|
| A buyer can share their download link | five downloads in 72 hours is the compromise between a free shop and a broken customer | if a link is shared publicly |
| The provider holds the money | the AI must never move money; the provider is the only party that can | never — this is a product rule |
| The provider's fee reduces the margin | it is per sale, not per month, and it is shown | if fees exceed the margin |
