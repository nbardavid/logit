# logit mobile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An installable PWA, paired by QR, that shows every workspace and lets the owner read, answer, stop and merge from their phone through an end-to-end encrypted relay on their VPS.

**Architecture:** A dumb Bun relay (`relay/`) forwards ciphertext between one host and its phones and serves the PWA. The host (`--host`) runs a `remote` thread that dials the relay, decrypts frames and answers a whitelist of calls, proxying chat ops to its own Unix socket the way a window does and calling plain Rust for reads (catalog, reports, transcripts, PRs). The PWA is a second Vite entry that reuses the app's hooks and components, with Tauri's `invoke`/`Channel` answered over the relay (the same seam `src/dev/mock-ipc.ts` uses).

**Tech Stack:** Rust (tungstenite + rustls, p256, hkdf, sha2, aes-gcm, rand, ureq, qrcode), Bun (`Bun.serve` WebSockets), React 19 + Vite, WebCrypto, `jsqr`.

**Spec:** `docs/superpowers/specs/2026-12-04-mobile-relay-design.md`

## Global Constraints

- No TCP listener on the Mac. The host only dials out (WebSocket client, HTTPS for push).
- The relay never sees plaintext, keys or the pairing token; the QR's secret is in the URL fragment.
- Crypto: P-256 ECDH, HKDF-SHA256, AES-256-GCM, one key per direction, 96-bit nonce = 4 zero bytes ‖ u64 big-endian counter.
- English everywhere in code and UI; bun only; checks `bun run lint && bun run format && bun test && (cd src-tauri && cargo test)`.
- Files the host writes with secrets (`mobile.json`) are mode 0600 in `store::data_dir()`.
- Phone scope v1: list, chat (live, send, question/permission cards, Stop), Report, PR merge. No terminals, git panel, servers, artifacts, settings, workspace creation.
- The host does not write the catalog (the window's `Store` caches it): remote calls that would (`chat_save`, `chat_forget`, `workspace_pause`, …) answer `null` without effect.
- DESIGN.md applies to every phone screen; touch rows 44px; no chat backgrounds on the phone.

## Review Focus

- Mac asleep or host down: the phone shows "Mac unreachable since HH:MM" with the last list, read only, and reconnects by itself (Task 7 test `shows_offline_state`).
- A removed phone reconnecting: the host drops it and the phone lands on the pairing screen, never a blank list (Task 4 `removed_device_is_refused`, Task 7 `unpaired_goes_to_scan`).
- A pairing token reused or older than 5 minutes is refused (Task 3 `token_once_and_expires`).
- Replayed or reordered frames are refused (counter must strictly increase) (Task 1 `replay_is_refused`).
- The host must not exit while a phone is paired, even with no window (Task 4 `paired_host_stays_up`).

---

### Task 1: Encrypted session (Rust and TS, one wire format)

**Files:**

- Create: `src-tauri/src/remote/mod.rs`, `src-tauri/src/remote/crypto.rs`
- Create: `src/mobile/crypto.ts`, `src/mobile/crypto.test.ts`, `src/mobile/crypto-vectors.json`
- Modify: `src-tauri/Cargo.toml` (p256 `ecdh`, hkdf, sha2, aes-gcm, rand, base64 already there), `src-tauri/src/lib.rs` (`mod remote;`)

**Interfaces:**

- Produces (Rust): `pub struct Keys { pub to_host: [u8;32], pub to_phone: [u8;32] }`; `pub fn derive(room: &[u8], es_sh: &[u8], ss_sh: &[u8], es_eh: &[u8]) -> Keys` (HKDF-SHA256, salt = room, ikm = concat, info = `b"logit-mobile v1"`, 64 bytes split); `pub struct Sealer { key, counter: u64 }` with `seal(&mut self, plain: &[u8]) -> Vec<u8>` (8-byte BE counter ‖ ciphertext‖tag); `pub struct Opener { key, last: Option<u64> }` with `open(&mut self, frame: &[u8]) -> Result<Vec<u8>, String>` refusing counter ≤ last.
- Produces (TS): `deriveKeys(room: Uint8Array, esSh, ssSh, esEh: Uint8Array): Promise<{toHost: CryptoKey; toPhone: CryptoKey}>`, `class Sealer { seal(plain: Uint8Array): Promise<Uint8Array> }`, `class Opener { open(frame: Uint8Array): Promise<Uint8Array> }`, `ecdh(priv: CryptoKey, pubRaw: Uint8Array): Promise<Uint8Array>` (raw uncompressed 65-byte points everywhere).

- [ ] **Step 1:** Rust tests in `crypto.rs`: `round_trip` (seal then open equals input), `replay_is_refused` (opening the same frame twice errs, an older counter errs), `tamper_is_refused` (one flipped byte errs), and `writes_vectors` which derives keys from fixed scalars and writes `src/mobile/crypto-vectors.json` `{room, ikm parts, toHost, toPhone, frame}` (hex) only when `LOGIT_WRITE_VECTORS=1`.
- [ ] **Step 2:** `cd src-tauri && cargo test remote::crypto` → fails (module missing).
- [ ] **Step 3:** Implement `crypto.rs`; run with `LOGIT_WRITE_VECTORS=1` once to write the vectors; commit the JSON.
- [ ] **Step 4:** `src/mobile/crypto.test.ts`: `matches the Rust vectors` (TS derive gives the same keys, TS opens the Rust frame and seals the same bytes for the same counter), `refuses a replay`.
- [ ] **Step 5:** Implement `crypto.ts` with WebCrypto (`HKDF`, `AES-GCM`, `ECDH` P-256). `bun test src/mobile` and `cargo test remote::crypto` pass.
- [ ] **Step 6:** Commit `feat(mobile): Encrypted session shared by the host and the phone`.

### Task 2: The relay

**Files:**

- Create: `relay/server.ts`, `relay/rooms.ts`, `relay/server.test.ts`, `relay/README.md`, `relay/logit-relay.service`, `relay/Caddyfile.example`
- Modify: `package.json` (`"test": "bun test src scripts relay"`, `"relay": "bun relay/server.ts"`)

**Interfaces:**

- Produces: `startRelay({ port: number, dataFile: string, staticDir: string }): { stop(): void; port: number }`.
- Wire (cleartext to the relay, JSON text frames): host connects `GET /r/<room>?role=host`, sends `{"t":"auth","proof":<hex HMAC-SHA256(secret, nonce)>, "secretHash"?:<hex sha256(secret)>}` after the relay's `{"t":"challenge","nonce":<hex>}`; the first host of a room registers `secretHash` (kept in `dataFile`), later hosts must prove it. Phone connects `GET /r/<room>?role=phone`; the relay gives it a `conn` id and sends the host `{"t":"open","conn"}`; frames: phone → `{"d":<b64>}` relayed to host as `{"conn","d"}`; host → `{"conn","d"}` relayed to that phone as `{"d"}`; `{"t":"close","conn"}` both ways. A phone in a room with no host gets `{"t":"host_offline","since":<ms|null>}`, and `{"t":"host_online"}` when it comes.
- Static: everything else is served from `staticDir` (the PWA), `index.html` for unknown paths, `Cache-Control: no-cache` on `index.html` and `sw.js`.

- [ ] **Step 1:** Tests: `registers a room then demands the same secret`, `forwards phone frames to the host and back by conn`, `tells phones the host is offline then online`, `closes a phone when the host says so`, `refuses frames over 1 MiB`, `serves index.html for unknown paths`.
- [ ] **Step 2:** `bun test relay` fails.
- [ ] **Step 3:** Implement with `Bun.serve({ websocket })`, rooms in memory + `dataFile` for `{room: {secretHash, lastHostAt}}`. One host per room: a new authenticated host replaces the old one.
- [ ] **Step 4:** `bun test relay` passes. README: build the PWA (`bun run build:mobile`), copy `dist-mobile/` and `relay/` to the VPS, systemd unit, Caddy for TLS.
- [ ] **Step 5:** Commit `feat(mobile): A relay that only moves ciphertext`.

### Task 3: Pairing state and Settings › Mobile

**Files:**

- Create: `src-tauri/src/remote/devices.rs`, `src/app/mobile-pane.tsx`, `src/app/mobile-pane.test.ts`
- Modify: `src-tauri/src/lib.rs` (commands), `src/app/settings-pane.ts` (a `mobile` pane, `SmartphoneIcon`, after Accounts), `src/app/settings-view.tsx`, `src/dev/mock-ipc.ts` (+ `src/dev/mobile.ts` fixtures: none paired, pairing, two phones), `src-tauri/Cargo.toml` (qrcode)

**Interfaces:**

- Produces (Rust, file `data_dir()/mobile.json`, 0600): `pub struct Mobile { relay: Option<String>, room: String, room_secret: String, host_key: String /*b64 pkcs8*/, vapid_key: String, awake: bool, devices: Vec<Device>, tokens: Vec<Token> }`, `pub struct Device { id: String, name: String, public_key: String, added_at: u64, last_seen: Option<u64>, push: Option<Value> }`, `pub struct Token { value: String, expires_at: u64 }`; `pub fn load() -> Mobile` (creates keys and room on first load), `pub fn save(&Mobile)`, `pub fn take_token(m: &mut Mobile, value: &str, now: u64) -> bool`.
- Tauri commands: `mobile_status() -> MobileStatus { relay, awake, devices: Vec<{id,name,addedAt,lastSeen}> }`, `mobile_set_relay(url: String)`, `mobile_set_awake(on: bool)`, `mobile_pair() -> { url: String, svg: String, expiresAt: u64 }` (token 5 min; url `https://<relay>/#p=<room>.<b64url host pub>.<token>`), `mobile_remove(id: String)`.

- [ ] **Step 1:** Rust tests: `first_load_makes_keys_and_room`, `token_once_and_expires` (5 min), `file_is_private` (mode 0600), `pair_url_has_secret_in_fragment_only`.
- [ ] **Step 2:** Fail, implement, pass (`cargo test remote::devices`).
- [ ] **Step 3:** Pane: Relay URL field (saved on blur, `https://` required, inline error), "Pair a phone" button showing the QR (SVG) with "Scan with your phone's camera" and the 5-minute countdown, then "Paired" when `mobile_status` shows a new device (poll 2 s while shown); list of phones (name, "Last seen 12 min ago"), Remove with inline confirm; "Stay awake while plugged in" switch. Empty state without relay: the field and one line "Run your own relay: see relay/README.md". Test the pure parts (`relayError(url)`, `lastSeenLabel(ms, now)`).
- [ ] **Step 4:** Check in `bun run web:dev` (chrome-devtools): every state screenshotted.
- [ ] **Step 5:** Commit `feat(mobile): Pair a phone from Settings`.

### Task 4: The host's link

**Files:**

- Create: `src-tauri/src/remote/link.rs`, `src-tauri/src/remote/calls.rs`
- Modify: `src-tauri/src/host.rs` (`serve` starts `remote::start(sock)`; the idle exit also needs `!remote::paired()`), `src-tauri/Cargo.toml` (tungstenite with `rustls-tls-native-roots`)

**Interfaces:**

- Consumes: Task 1 `derive/Sealer/Opener`, Task 3 `load/save/take_token`, relay wire of Task 2.
- Produces: `pub fn start(sock: PathBuf)` (thread; reloads `mobile.json` when its mtime changes; connects when a relay is set and a device or a live token exists; backoff 1 s → 30 s); `pub fn paired() -> bool`.
- Handshake per phone conn: phone's first frame is cleartext-to-host JSON `{"hello":{"phone":<b64 static pub>,"eph":<b64>}}`; host answers `{"hello":{"eph":<b64>}}`; keys = `derive(room, ECDH(phoneEph, hostStatic), ECDH(phoneStatic, hostStatic), ECDH(phoneEph, hostEph))`. The first sealed phone frame is `{"pair":{"token","name"}}` for a new phone (host `take_token`, stores the device) or anything for a known one; an unknown phone without a valid token gets `{"t":"close","conn"}` with reason `unpaired`.
- Sealed messages: phone → `{"id":n,"cmd":string,"args":object}`; host → `{"id":n,"ok":value}` | `{"id":n,"err":string}` | `{"chan":string,"line":string}` | `{"event":"host_list","list":HostList}` every 2 s while a phone is connected.
- `calls.rs`: `pub fn call(cmd: &str, args: &Value, chans: &mut Chans) -> Result<Value, String>`. Whitelist: `catalog` (`store::load` from disk), `report_get`, `report_list`, `chat_history`, `host_status`, `claude_models`, `shown_image`, `pr_view`, `pr_view_url`, `pr_merge`, `pr_merge_url`, `chat_open` (opens a host socket connection as `host_client` does and pumps lines to `{"chan":<args.onLine id>}`), `chat_send`, `chat_stop`; catalog writes answer `null`; anything else errs `not available on the phone`.

- [ ] **Step 1:** Tests: `whitelist_refuses_terminals` (`term_open` errs), `catalog_writes_are_ignored`, `handshake_pairs_with_a_token` and `removed_device_is_refused` (drive `link` against an in-process fake relay: a `std::net::TcpListener` on 127.0.0.1 in the test only), `paired_host_stays_up` (serve's idle check keeps going while `paired()`), `chat_lines_reach_the_phone` (fake host socket).
- [ ] **Step 2:** Fail, implement, pass. `cargo test` whole crate passes.
- [ ] **Step 3:** One line in `CLAUDE.md` › Hard rules: "The host may dial out to the user's own relay (logit mobile); nothing ever listens."
- [ ] **Step 4:** Commit `feat(mobile): The host answers paired phones through the relay`.

### Task 5: Push and staying awake

**Files:**

- Create: `src-tauri/src/remote/push.rs`, `src-tauri/src/remote/awake.rs`
- Modify: `src-tauri/src/remote/link.rs` (stores `{"push":subscription}` from a phone; calls `push::moments`), `src-tauri/Cargo.toml` (ureq, p256 `ecdsa`)

**Interfaces:**

- Produces: `pub fn encrypt(sub: &Subscription, payload: &[u8]) -> Vec<u8>` (RFC 8291 aes128gcm), `pub fn vapid_header(endpoint: &str, key: &SigningKey, now: u64) -> String` (RFC 8292, `sub` = `mailto:logit@localhost`, exp 12 h), `pub fn moments(prev: &Seen, list: &HostList, reports: &[Report]) -> (Seen, Vec<Moment>)` where a moment is a chat that became `waiting`, or a report whose state became question/review/ready/blocked; `Moment { workspace: String, text: String }` text = `"<task> · <Question|To review|PR ready|Blocked|Waiting>"`. Skipped while a phone has that workspace open (`{"viewing":workspaceId}` from the phone). `awake::hold(on: bool)` spawns/kills `caffeinate -s -w <host pid>`.
- [ ] **Step 1:** Tests: `encrypts_rfc8291_example` (RFC 8291 §5 vector), `vapid_is_es256_jwt`, `moment_once_per_stop`, `no_push_while_viewing`, `awake_only_when_paired_and_on`.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat(mobile): Push when a workspace needs you, and stay awake`.

### Task 6: The phone's transport

**Files:**

- Create: `src/mobile/transport.ts`, `src/mobile/transport.test.ts`, `src/mobile/pairing.ts`, `src/mobile/pairing.test.ts`

**Interfaces:**

- Consumes: Task 1 TS crypto, Task 4 wire.
- Produces: `parsePairing(hash: string): {room; hostKey: Uint8Array; token} | null`; `loadIdentity(): Promise<Identity | null>` / `saveIdentity(i)` (IndexedDB: relay origin, room, host key, non-extractable phone key pair, paired flag); `connect(identity, onStatus: (s: LinkStatus) => void): Link` with `LinkStatus = 'connecting' | 'online' | {offline: number | null} | 'unpaired'`; `Link.invoke(cmd, args)`; `installIpc(link)` which installs `window.__TAURI_INTERNALS__` (via `mockIPC` from `@tauri-apps/api/mocks`) so `invoke` and `Channel` from `@tauri-apps/api/core` go over the link; reconnects with backoff 1 s → 15 s and re-opens live channels (`chat_open` with `start: null`).
- [ ] **Step 1:** Tests against a fake host in the test (an in-memory relay pair): `parses the QR fragment`, `pairs then calls catalog`, `streams chat lines to a Channel`, `reports offline then online`, `unpaired goes to scan`, `reopens channels after a reconnect`.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat(mobile): The phone talks to the host over the relay`.

### Task 7: The PWA

**Files:**

- Create: `mobile.html`, `src/mobile/main.tsx`, `src/mobile/shell.tsx` (list), `src/mobile/workspace.tsx` (Chat / Report tabs, composer), `src/mobile/scan.tsx` (first-run and camera scan with `jsqr`), `src/mobile/status-bar.tsx` (offline/connecting line), `src/mobile/sw.ts`, `public/mobile/manifest.webmanifest`, `public/mobile/icon-*.png`, `src/mobile/shell.test.ts`, `src/dev/mobile-preview.ts`
- Modify: `vite.config.ts` (a `mobile` mode: input `mobile.html`, outDir `dist-mobile`), `package.json` (`"build:mobile": "vite build --mode mobile"`), `src/app/use-chats.ts` / `use-catalog.ts` only if they call commands at import time the phone cannot answer (guard behind a `phone` flag, no behaviour change on desktop)

**Interfaces:**

- Consumes: Task 6 `installIpc`, the app's `useCatalog`, `useChats`, `needs.ts`, `sidebar-tree.ts`, `transcript.tsx`, `question-card.tsx`, `report-view.tsx`.
- Screens (spec › Phone screens): list grouped by project in sidebar order, "Needs you · n" first, rows 44px with loader/stop word/colour word/age, unread bold + amber tint, Parked folded; workspace: back, title, Chat | Report tabs (Report first when a page exists), composer pinned over the keyboard (`visualViewport`), Stop while working; sends `{"viewing":id}` on enter/leave; first run / unpaired: "Open logit › Settings › Mobile and scan the code" with Scan; in Safari not standalone after pairing: "Add to Home Screen" with the Share icon; notifications asked once, from a button, after install.
- Preview: `bun run web:dev` then `http://localhost:1420/mobile.html?preview` uses `src/dev/mock-ipc.ts` instead of the link, with `?offline`, `?unpaired`, `?pairing` flags.
- [ ] **Step 1:** Tests on pure parts: `orders needs first`, `shows_offline_state` (`statusLine({offline: t}, now)` → `Mac unreachable since 14:02`), `report tab leads when a page exists`.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Check at 390×844 with chrome-devtools emulation: list, chat with a question card, report, offline, unpaired, add-to-home-screen; keyboard open over the composer. Screenshots on the task page.
- [ ] **Step 4:** `bun run build:mobile` builds; the bundle has no xterm (check `dist-mobile` for `xterm`).
- [ ] **Step 5:** Commit `feat(mobile): The phone app`.

### Task 8: End to end

- [ ] **Step 1:** Run the relay locally (`bun relay/server.ts` with `dist-mobile`), a dev build with `LOGIT_PROFILE=gui-dev` pointed at `http://localhost:<port>` (allow `http://localhost` in `relayError` for dev only), pair a Chrome mobile-emulated tab by opening the pair URL; read a chat, answer a question, stop, close the desktop window and keep using the phone.
- [ ] **Step 2:** All checks: `bun run lint && bun run format && bun test && (cd src-tauri && cargo test)`.
- [ ] **Step 3:** Result on the task page; what remains for the owner: deploy the relay on the VPS (README), pair the real iPhone, check push on iOS.
