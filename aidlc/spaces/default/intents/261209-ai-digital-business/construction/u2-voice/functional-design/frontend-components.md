# Frontend Components — u2-voice

One screen is owed by this unit: **`/connection`**. Everything else it changes is an addition to a screen u1 already built.

## Component hierarchy

```
ConnectionPage (server component)
├── ConnectionStateCard      state word, account handle, expiry, plain sentence
├── TokenForm                paste-token field, Verify, error line      (client)
├── DisconnectButton         confirm, then disconnect                  (client)
└── ConnectionHistoryList    the last five ConnectionChecks, newest first
```

Shared components come from u1 and are not rebuilt: `Button`, `Banner`, `Empty`, `Field`, and the tokens in `tokens.css`.

## Props and state

| Component | Props | Local state |
|---|---|---|
| `ConnectionStateCard` | `state`, `accountRef?`, `displayName?`, `tokenExpiresAt?`, `sentence` | none — server-rendered |
| `TokenForm` | `mode: connect \| reauthorise`, `onDone(result)` | `token` (never persisted in the client), `pending`, `error` |
| `DisconnectButton` | `disabled` | `confirming` |
| `ConnectionHistoryList` | `checks[]` | none |

No component holds the token beyond the submit handler. The field is cleared the moment the request returns, whether it succeeded or failed.

## Interaction flows

**Connect (first run).** The screen is the only reachable destination when `state = not_connected`. The owner pastes a token and presses **Verify**. On success the card shows `Connected`, the handle, and the expiry date; the queue becomes reachable. On failure the error line shows the platform's own sentence, in plain words, and nothing is stored.

**Re-authorise.** Identical, with the heading "This connection has expired" and the reason from the newest `ConnectionCheck`.

**Disconnect.** One confirmation ("Nothing will post until you connect again"), then the state becomes `Not connected` and every other screen shows the connect banner.

**Publish failure while the operator is on another screen.** One banner, site-wide, naming the problem. It is dismissible; the state word on `/connection` stays authoritative.

## Form validation

| Field | Rule | Message |
|---|---|---|
| token | required, trimmed, at least 40 characters, no spaces | "That doesn't look like an access token." |
| token | verified with one read call before it is saved | "Instagram refused this token: <platform sentence>." |
| token | pasted with surrounding quotes or a `Bearer ` prefix | stripped silently before verifying |

## API integration points

| Call | Route | Use |
|---|---|---|
| `POST /api/connection` | verify + store a token | Connect, Re-authorise |
| `DELETE /api/connection` | destroy the token | Disconnect |
| `GET /api/connection` | state, handle, expiry, newest check | the screen and the site-wide banner |

All three require an owner session (u1's `requireOwner`). None returns the token, in whole or in part, on any path.

## Accessibility

- The state is a heading plus a sentence, never a coloured dot alone (BR1.2).
- The token field is a `type="password"` input with a visible label and a show/hide control.
- The verification result is announced in a live region.
- The screen is scanned on every CI run by the same `axe` suite as u1's screens.
