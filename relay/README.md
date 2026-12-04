# logit relay

Moves encrypted frames between your Mac's logit host and your phones, and serves the phone PWA.
It never sees keys or plaintext. Needs [Bun](https://bun.sh) on the VPS.

## What the relay can and cannot see

- It never sees your messages or keys: every frame between the Mac and a phone is end to
  end encrypted, and the pairing secrets stay in the QR code's `#` part, which browsers never
  send.
- It does serve the phone app's code. Whoever controls the relay could ship a phone app that
  reads everything. Run it on a server you control.

## Setup

1. Build the PWA: `bun run build:mobile` (writes `dist-mobile/`).
2. Copy `dist-mobile/` and `relay/` to the VPS, e.g. `/opt/logit/`.
3. Run it: `bun relay/server.ts` with these env vars:
   - `HOST` (default `127.0.0.1`: only the TLS proxy on the same machine reaches it)
   - `PORT` (default `8787`)
   - `LOGIT_RELAY_DATA` (JSON file for room registrations, default `relay-data.json`)
   - `LOGIT_RELAY_STATIC` (the PWA folder, default `dist-mobile`)
4. Keep it running: copy `logit-relay.service` to `/etc/systemd/system/`, adjust paths, then
   `systemctl enable --now logit-relay`.
5. TLS: put Caddy in front (`Caddyfile.example`), it gets the certificate itself and proxies
   to `127.0.0.1:8787`.

## Updates

`bun run deploy:relay` builds the phone app, copies it and the relay to your server and
restarts the relay only when its code changed. Set the target once in `.relay-deploy`
(git-ignored), e.g. `my-vps:/srv/logit-relay`, or in `LOGIT_RELAY_DEPLOY`. With a target set,
`bun bump` deploys after each release. Phones load the new app the next time they come back
to the front (never while something is typed); nothing to reinstall.
