# logit mobile — design

## Intent

The owner leads several agents at once. When away from the Mac, they lose sight of them: an
agent can sit on a question for hours. logit mobile gives back the sidebar and the chats on the
phone: see who needs you, read a chat live, answer it, stop it, merge a ready PR. It is done
properly: a real mobile layout, installable, with notifications.

## Goals

- An installable PWA (add to home screen, standalone, its own icon) built from the same React
  code as the desktop app, laid out for a phone.
- Paired in one scan: Settings › Mobile shows a QR code; the phone's camera opens the PWA,
  paired. No account, no password.
- Works from anywhere, with the Mac's window closed (the host answers).
- v1 on the phone: the workspace list in sidebar order with each row's state, stop word and
  unread ("Needs you" first); a workspace's chat, live, with its composer, question cards,
  permission cards and Stop; its Report page; Merge on a ready PR card.
- Push notifications when a chat asks, waits or a page stops (Question, To review, PR ready,
  Blocked), the same moments that tint a sidebar row.

## Non-goals (v1)

- Terminals, the git panel (stage, discard), servers, artifacts, settings, backgrounds.
- Creating a workspace from the phone (the composer): v2.
- Several Macs on one phone: one pairing per profile; a second Mac is a second pairing, shown as
  a switch later.

## Anti-goals

- A server on the Mac. The hard rule stays: nothing listens on any port on the Mac.
- A relay that can read anything. The relay only moves ciphertext; owning the VPS reveals
  nothing but timing and sizes.
- A second, thinner UI that drifts from the desktop. The phone renders chats with the same
  components (`src/chat`, `src/report`, `src/cards`).

## Constraints

- CLAUDE.md hard rule: no TCP listener on the Mac. Outbound connections are allowed: the host
  already calls GitHub and Claude's usage endpoint. The relay link is one more outbound
  connection (a WebSocket client). CLAUDE.md gets one line saying so.
- The owner hosts the relay on their own small VPS. The project is open source, so anyone runs
  their own; no relay run by us.
- bun only for JS. iOS Safari is the first target (Web Push needs the PWA added to the home
  screen, iOS 16.4+).

## Approaches

1. **Self-hosted relay, end-to-end encrypted (picked by the owner).** The host dials out to the
   relay; the phone dials the same relay; the relay pairs them by room and forwards opaque
   frames. Works anywhere, nothing on the phone but the PWA, push is possible.
2. Tailscale: the Mac listens on the tailnet only, the phone runs Tailscale. No relay to host,
   but it breaks the no-listener rule and needs an app on the phone. Rejected.
3. Read-only first: same relay, nothing sent from the phone. Rejected: the point is unblocking
   an agent from outside.

## Design

### Pieces

- **`relay/`** (new, in this repo): a Bun server, a few hundred lines. It serves the built PWA
  as static files and one WebSocket endpoint, `/r/<room>`, with two roles: `host` (one) and
  `phone` (many). It forwards each frame from a phone to the host and from the host to the
  phone it names, nothing else. Rooms are created by the first host that proves the room key
  (an HMAC challenge with a room secret the relay keeps after the first connect). No database
  beyond one JSON file of rooms. Deployed behind Caddy (TLS) with a systemd unit; a short
  `relay/README.md` gives the three commands.
- **Host side** (`src-tauri/src/remote.rs`, new): a thread in `--host` mode that, when a phone
  is paired, keeps one WebSocket to the relay (reconnect with backoff), decrypts frames and
  answers them. It serves a whitelist of calls and nothing else:
  - read: `catalog`, `peek`/`list` (states, unread), `chat_history`, `report_get`,
    `report_list`, PR status;
  - live: `chat_open` streams (the same lines a window gets);
  - write: `chat_send`, `chat_stop`, `host_answer` (question and permission cards), PR merge,
    `workspace_pause` (unpark on send already holds).
    The app-process functions it needs (`store::catalog`, `report::report_get`, `chat_history`,
    the PR read and merge) are plain Rust in the same binary; they are called from the host, not
    through Tauri. Anything that today exists only as a window `ask` stays out of v1.
- **The PWA** (`src/mobile/`, a second Vite entry `mobile.html`): the same React tree with a
  phone shell and a `relay` transport in place of Tauri's `invoke`/`Channel`, the way
  `src/dev/mock-ipc.ts` already swaps IPC in the browser preview. Built with `bun run
  build:mobile`, copied to the relay.
- **Settings › Mobile** (desktop): relay URL (the owner's VPS), "Pair a phone" shows the QR,
  the list of paired phones with their last seen time and Remove (inline confirm).

### Pairing and crypto

- The host has a long-lived P-256 key (WebCrypto supports P-256 everywhere; X25519 is not yet
  reliable in Safari). The QR encodes `https://<relay>/#p=<room>.<host public key>.<one-time
  token>`: the fragment never reaches the relay's logs.
- The phone makes its own P-256 key (non-extractable, kept in IndexedDB), sends its public key
  and the token to the host through the relay. The host accepts the token once, within five
  minutes, and stores the device (name from the user agent, public key, added at).
- Each connection: ECDH of the static keys plus ephemeral keys on both sides, HKDF to an
  AES-256-GCM key per direction, counters as nonces. Removing a device in Settings drops its
  key; its next frame is refused.

### Push

- The host holds a VAPID key pair. The phone sends its Web Push subscription through the
  encrypted channel; the host sends pushes itself (outbound HTTPS to Apple/Google), with the
  payload encrypted to the subscription as Web Push requires. The relay is not involved.
- Pushed moments: a chat waits on a question or permission; a page stops (Question, To review,
  PR ready, Blocked). One push per moment, nothing while the phone has that workspace open.
  Text: the workspace's task and the stop word, e.g. "Fix the boat screens · Question".

### Phone screens

```
┌──────────────────────────┐   ┌──────────────────────────┐
│ logit            ● Mac   │   │ ‹  Fix the boat screens  │
│ Needs you · 2            │   │    Chat   Report         │
│ ● Fix boat screens  Q    │   │                          │
│ ● Mobile relay   PR ready│   │  …transcript…            │
│ rainhub                  │   │  ┌ Question card ──────┐ │
│ ⠋ RAI-4277 renders  amber│   │  │ option A (Recom.)   │ │
│   Sync quotas       teal │   │  └─────────────────────┘ │
│ Parked · 3            ›  │   │ [ Message…        ] [↑]  │
└──────────────────────────┘   └──────────────────────────┘
```

- List: projects as groups, rows as the sidebar's (loader, stop word, colour word, age, unread
  bold and amber tint), Parked folded. Pull to refresh is not needed: it is live.
- Workspace: Chat and Report as two tabs at the top (Report first when the page exists, as on
  desktop); the composer pinned above the keyboard; Stop replaces Send while working.
- States: Mac offline ("Mac unreachable since 14:02", the last known list greyed and read
  only), relay unreachable, pairing expired or removed (back to "Scan the QR in logit ›
  Settings › Mobile"), loading skeletons from the desktop's.
- Look: DESIGN.md's light, flat, system font; 44px rows for touch; no chat backgrounds.

### Keeping the Mac reachable

A sleeping Mac answers nothing. Settings › Mobile has "Stay awake while plugged in", on by
default once a phone is paired: the host holds a `caffeinate -s` assertion while on AC power.

## Decisions made without the owner (to check)

- The relay is Bun (not Rust): one language with the PWA, trivial to deploy on a VPS.
- Crypto on P-256 for Safari support.
- Pushes sent by the host, not the relay, so the relay stays a dumb pipe.
- Creating a workspace from the phone is v2.
- Stay-awake on AC is on by default after pairing.

## Left to the builder

- Frame format (JSON inside the AES-GCM envelope, mirroring the host's line protocol).
- Reconnect timings, history paging for long chats on a phone connection.
- How the React tree is split so the phone bundle leaves out terminals and xterm.
