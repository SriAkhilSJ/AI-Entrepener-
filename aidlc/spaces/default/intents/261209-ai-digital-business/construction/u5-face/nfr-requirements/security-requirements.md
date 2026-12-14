# Security Requirements — u5-face

This unit shows everything. The risk is that it shows it to the wrong person, or shows more than it should.

| ID | Requirement | Why | How it is checked |
|---|---|---|---|
| S51 | The dashboard and Settings require an owner session; there is no public view | the money and the activity are the owner's | route test: 401 without a session |
| S52 | The export never contains a secret: no Instagram token, no provider key, no webhook secret, no encryption key | an export is shared, mailed and backed up | export test greps for every known secret name and a token-shaped string |
| S53 | The export carries the buyer's provider reference and no other personal data | a sale needs an order reference, not a person's life | export schema test |
| S54 | The Run now route is owner-only and rate-limited to one run a minute | a public trigger is a way to spend the owner's tokens | 401 test, sixth-in-a-minute test |

## Accepted risks

| Risk | Why accepted | What changes it |
|---|---|---|
| the dashboard shows money to anyone with the owner's session | one user, one login; a second factor is out of scope for version one | if a second user is added |
| the export is a plain JSON file | it must be readable by a person and by a spreadsheet | if it ever leaves the owner's machine by our hand |
