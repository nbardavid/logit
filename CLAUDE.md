# logit

## The goal

The most pleasant app for working with Claude on several things at once. Each piece of work
gets its own git worktree, with its chats and terminals beside it. The bar is "the perfect
app": every rough edge counts, and UX beats feature count.

Conductor.build is the reference for layout, density and feel. Copy how it works, never its
branding.

## Product decisions (made by the owner; don't reopen them without asking)

- **Standalone.** No dependency on aimux's daemon, no `aimux` CLI, nothing imported from the
  aimux repo. The aimux TUI is a separate product and stays as it is. On first launch, the
  app imports aimux's project list once, read-only.
- **Work runs in the background.** Our own host process (the app's binary in `--host` mode,
  modelled on aimux's daemon, not shared with it) owns every Claude and every terminal.
  Quitting the window leaves them running; reopening shows them live, including what
  happened meanwhile. An app update restarts only the window; the host restarts only when
  its own protocol changed. One host per profile.
- **Two kinds of tab only: Chat and Terminal.** A chat is native Claude: the real `claude`
  binary run headless over stream-json, drawn by our own UI, so everything Claude Code can
  do keeps working. No Claude Code TUI inside a terminal tab.
- **Codex is the one other assistant.** A chat may run Codex instead: `logit --codex-chat`
  (`codex.rs`) drives `codex app-server` and speaks Claude's stream-json to the window, so
  the same chat UI draws it. Codex runs with the user's own Codex config and login; its models
  come from Codex itself (`model/list`), as `codex:<id>`. The model picker has a vertical
  rail on its left, one logo per assistant (its name as the tooltip; ←/→ with an empty
  search). A chat can move to the other assistant mid-way, in the same tab: the transcript
  stays, a "Continued with Codex" note marks it, and the new one is told the conversation so
  far (refused while a turn works). No other assistants.
- **Sign-in is logit's own window.** A signed-out assistant shows a "Sign in" card in the chat
  in place of the raw error; Claude (`claude auth login`, its `$BROWSER`) and Codex
  (app-server `account/login/start`) open their page in a small logit window that closes
  itself when done, then the failed prompt goes out again. Settings › Accounts has Codex.
- **Everything is a worktree.** The main checkout is the project, never a workspace. No "root".
- **Workspaces are named from their first prompt**, as the aimux TUI does: each is made on a
  colour from a fixed pool (folder and `logit/amber` branch), then one quick headless Claude
  call (haiku, `naming.rs`) gives it a title and a `<type>/<subject>` branch. The folder keeps
  the colour, which stays the colour word in the sidebar. Any failure keeps the colour. The
  user can rename a workspace in place (the name only). The composer does not show the
  branch name.
- **One composer for new work** (⌘N): project, prompt, base branch, model. The base branch
  is preselected (the repo's default), with recent picks and search. Enter creates.
- **Models come from Claude Code itself** (its `initialize` answer), never a hardcoded list.
  Effort is an "Intelligence" slider. ⇧⌘/ steps through it.
- **Git does what the aimux TUI does, no more:**
  - stage, unstage, discard (asks twice), push/publish;
  - the PR at the top right of the git panel, with its status and one action: merge, then
    delete the workspace once merged.
  - No commit message box: nobody commits by hand anymore. No "create PR": without a PR,
    "Ask for PR" sends the workspace's chat a prompt and Claude opens it with gh.
- **Sidebar rows** lead with the workspace's task (its first chat's title, or the name the
  user gave it) behind the agent's state (working loader, waiting, done; nothing when idle),
  the colour word and age at the right. A row that finishes or waits flashes once in green or
  amber and keeps a faint wash from its left edge, as in the aimux TUI. No colour bars.
- **The working loader** is braille drawn as ink dots (only the lit ones), the same one
  everywhere something works; Settings › Appearance picks it among the square loaders.
- **Artifacts** Claude publishes (Claude Code's own `Artifact` tool, always on) open
  in the right panel's Browser, logged in to claude.ai once: one Browser surface, the title
  opening a searchable list of them in the page's place. They never take the keyboard.
- **Reports**: each workspace has one page for its task, which its agent keeps with logit's
  `report` tool from the start of the work to its end. Its head is a title, the ticket and a
  state (working, question, review, ready, done, blocked) with an optional step; under it,
  six sections in a fixed order: the ticket, what it understood, what it will do (the plan,
  today beside the mockup), progress (its own steps, one wrapping line of marks), the result
  (real screens, what ran, the PR) and what is left for the user. Each call sets only what it
  gives: a section given replaces that section, the rest stays; `reset` starts a new page.
  Sections are blocks (text, callout, steps, table, decisions, screens, left), the same ones
  `show` draws in the chat without storing anything. Old pages load mapped onto the
  sections. The page comes beside the chat only when it has something to say (see the next
  point), and is one click away the rest of the time. Shown, it splits the area: the chat on the
  left, the page on the right at about half the width, as a published page does; what the user
  opens among the other tabs keeps the narrow panel (the divider drags, each width is kept).
  Switching workspace switches both halves. The question is asked only in the chat's inline card; the page shows
  its state, never the question a second time. A page is never greyed: only a stopped state
  (question, review, ready, blocked) whose chat clearly went on is outdated, and then only its
  state line falls back to the chat's own signal; working never is.
- **The right thing comes by itself, then goes.** At most two things on screen: the chat, and
  one thing beside it. The right panel is shut by default and opens by itself at these moments.
  A page that came stays while the agent works on, to look at and try:

  | Moment                    | What comes beside the chat                                  | What makes it leave    |
  | ------------------------- | ----------------------------------------------------------- | ---------------------- |
  | The agent works           | Nothing new; the page already up stays                      |                        |
  | It shows something        | The page it points at or publishes, or the task page        | Something else to show |
  | It asks a question        | What it is about: that page, else the task page at its plan | Something else to show |
  | It has finished           | The result: what it showed last, else the page it worked in | Something else to show |
  | A page or a server breaks | The page with its error under it, or the servers            | It is fixed (it runs)  |
  | The PR can be merged      | The PR with its Merge button                                | The merge              |
  - Two at once: the question, then what is broken, the PR, the result, what it shows. While the
    agent works, only what it shows or asks comes; the rest waits for its end.
  - Nothing opens or changes while the user types (3 s after the last key), clicks or scrolls
    (1.5 s), reads back, selects, drags or works in the panel. It comes after, if still true.
  - The next message or an answer never shuts the panel. An error fixed gives the page back; the
    merge leaves the chat alone. What the user opened stays until they close it or open
    something else. What they closed does not come back for the same reason.
  - It never takes the keyboard. Arriving at a workspace, it is already as it should be, without
    sliding. When nothing fits, nothing shows.
  - What could not come is a dot on the panel's button (its tooltip says what); a click or ⌥⌘B
    opens it.
  - The rule is one pure function, `beside.ts`; nothing else opens the panel by itself. `?beside`
    in the preview plays every moment.

- **Showing, not telling.** An option of Claude's question can carry a picture (`preview`, a
  file in the worktree): it is drawn as a small tile, whose words pick
  and whose picture opens every option side by side over the window, to compare and pick there. Any
  enlarged screenshot, in the chat or the Report, takes numbered notes that go to the composer,
  never sent directly. A screen can be a short clip (mp4, mov, webm). A clip that shows more than
  one thing carries its own timed notes (`notes` on its step, never a table of times): the
  sentence of the moment under the picture, a line cut into moments, held long enough to read,
  played once. A sound file plays right in the chat (`show`'s audio block), its waveform the bar
  to move in.
- **What Claude looks at is in the chat.** Every image a tool gives it (a screenshot, a picture
  it reads) shows by itself under its line of work, folded or not, without a call: one line of
  small tiles per run of work, `+4` for the rest. `show` stays for what it wants the user to
  see, large. The host keeps each once in the profile's `seen/` folder (`seen.rs`), 30 days.
- **The sidebar says who needs the user.** No separate mode: each row says its page's stop in
  one quiet word (Question, To review, PR ready, Blocked) before the colour word. Only what is
  unread asks: the amber tint and the bold title last until the user opens that workspace,
  and come back on a new page stop, a new wait or a new finished turn. "Needs you", under
  Search, holds the ink count of unread rows; ⌘0 (or a click on it) goes to the next one in
  sidebar order, wrapping, and says "Nothing needs you" for a moment when none is left.
  No card pops up over the app for any of it.
  Right-click Park puts a workspace aside: parked rows sit in a "Parked" group at the foot of
  their project, folded by default with its count, and never count, flash or tint. Sending a
  message unparks. Park is the catalog's `paused` flag (kept like the name); what was seen is
  kept per window in localStorage.
- **The right panel holds surfaces**, as tabs, one shown at a time, opened by the user or come
  by itself: Git (the files), Pull request
  (the PR, its checks, Push / Merge / Ask for PR), Report and Browser, each with its letter.
  Nothing open shows "Open a surface", the same list "+" gives. No terminal on the right.
  The Browser is a real one (address bar, back/forward, any web page or local server, a
  search). Pages of this Mac's servers run in real Chromium: the user's installed Chrome (or
  Chromium, Brave, Edge), started without a window and with a profile of logit's (`chrome.rs`),
  over a pipe, never a debugging port; the panel draws its picture and sends the pointer and
  the keys. One profile for every workspace, kept on disk: sign in once, signed in everywhere,
  after a restart too. A page off screen is frozen after 30 s and closed after 10 min (never one
  on screen, one an agent works in, or, for closing, one the user typed in), its address kept:
  it opens again there. The user's own Chrome profile and cookies are never touched. The rest of
  the web (artifacts on claude.ai) stays in Tauri's native webview laid over the panel, which
  is also the fallback on a Mac without Chrome. No Electron, no bundled browser.
- **The agent works in the right panel's Browser**, not in a Chrome of its own: logit's
  `browser` tool drives the page the user sees (read, click, type, select, scroll, press,
  upload, screenshot, console, sizes…), several steps per call, and `point` rings one element
  and says one sentence beside it. Only pages served by this Mac are driven; any page can be
  pointed at. A page is the project's real app, whole, on a real screen shown in the middle of
  the panel, zoomed down to it: a 1240 × 1000 desktop by default (a laptop's, less a browser's
  sidebar), or the one picked in the bar's menu (1440, large desktop, tablet, phone, the
  panel's width), never a component taken out of it. An agent working in a page does not
  bring the Browser: a `point` does, as does a finished turn or a question about that page.
  Nothing follows the agent, no code is shown. The addresses of local servers in an answer are
  links into it.
  It films too (`record`, a `note` on any step, `stop`; `film.rs`): the clip comes back with its
  notes and their times, taken from the recording itself, dead time cut, encoded by macOS
  (AVFoundation, H.264), 120 s at most. The agent never works out a time.
- **The user points at the page too.** Over a page of this Mac, holding ⌘ rings the element under
  the pointer with its plain name ("Pay" button); ⌘-click takes it into the workspace's chat as
  a chip in the composer, which takes the keyboard. Several can go in one message, × drops one,
  nothing is sent by itself, and the page never hears the click. The bar's button does the same
  for one click, without the key. The user only ever reads the name. The agent gets a short
  block (`chat/grab.ts`): address, target for the `browser` tool, look, trimmed HTML, and in a
  React dev build the components with their file and line, or none, never a guess. It is bounded
  and marked as page content, not the user's words; what is typed in a field never goes in it.
  The transcript shows the chips, after a reload too. Pages Chrome does not draw don't offer it.
- **Agents write to each other**, whatever their model, with logit's `relay` tool: to another
  workspace, or to "codex" / "claude", a chat logit opens beside in the same workspace (no
  screen or keyboard taken) and keeps for the next messages. It lands as a prompt in the same
  queue as the user's, visibly not theirs. The sender goes on; the final answer of the turn that
  took it comes back by itself, as a message. `chat_send` is signed the same way, but nothing
  comes back by itself.
  - Every message is a signed, bounded `<relay>` block (`exchange.rs`, read by `chat/relay.ts`;
    `relay-sample.txt` is tested by both): who, where, which message it answers, and that it is
    not the user's word, never a permission to commit, push, merge or delete.
  - The host matches answers, by the prompt's id, so it works with the window closed; only
    opening a new chat beside takes the window. Who waits, and each exchange's count, are kept in the
    profile's `relays.json`: after a host restart, a message still awaited shows as failed as soon
    as its chat opens, and its agent gets one notice, behind the next prompt that chat takes (no
    chat is woken, nor a turn paid, for it alone).
  - Six messages at most in one exchange without the user stepping in, an ask counting its answer;
    then the tool refuses. A receiver stopped, failed, signed out, out of quota or closed sends
    a short notice in place of the answer.
  - Drawn as a plain bubble tinted by the assistant that wrote it, its whole text readable in
    both chats: left what this chat's agent sends (with "Delivered", "Read by Codex", or why
    not), right what it gets. Never a card, a tail or an effect. It is not the user's reply: a
    page's stop and "Needs you" stay.
- **Sub-workspaces live in the sidebar.** A workspace a chat starts with logit's MCP
  (`workspace_create`) is a full row right under the workspace that started it, indented
  behind a hairline elbow (no colour bars, no avatars), its own children under it the same
  way. It has its own state, stop word, unread and menu, counts in "Needs you" on its own, and
  ⌘0, ⌘1–9 and ⌥⌘↑/↓ go through it in sidebar order; a parent's row speaks only for its own
  chats, never rolls its children up. A parent shows how many sit under it with a chevron and
  folds them (open by default, kept per window); folded, an amber dot and count say what
  below asks. Parking a parent parks its children with it (still nested); a child can be
  parked alone. Deleting a parent leaves its children as rows of their own. There is no
  Agents tab: in-chat sub-agents (Claude Code's Task) stay cards in the transcript.
- **No modal for anything quick.** Use inline confirmation, right-click menus, in-place
  rename. Two dialogs only: the composer, and Settings (⌘,), a window with its sections down
  its left side, over the app without a veil.
- **Closing the window loses nothing**: chats and terminals keep running in the host.
  After a reboot or a host restart, chats come back (reloaded from Claude Code's transcript
  and resumed); terminals don't.
- **Quotas** come from Claude's OAuth usage endpoint (poll every 180 s at most, or it
  throttles). A chat's cost is Claude Code's API-price estimate, not what the subscription
  bills.
- **Client label.** Every `claude` we launch sets `CLAUDE_CODE_ENTRYPOINT=logit`
  (`chat.rs`), naming the app instead of the headless default `sdk-cli`, which drains the 5h
  window about twice as fast for the same tokens (anthropics/claude-code#97074). Never
  pretend to be another client (`cli`, `claude-vscode`).
- **It feels native**:
  - keyboard first: ⌘N, ⌘T chat, ⇧⌘T terminal, ⌘W (twice if the agent is working), ⌘P,
    ⌘0 next that needs you, ⌘1–9 workspaces (sidebar order), ⌃1–9 tabs, ⌃Tab / ⌃⇧Tab tabs, ⌥⌘↑/↓ workspaces,
    ⌘S (⌘B too) the sidebar, which slides out over the content from the left edge while hidden,
    ⌥⌘B, ⌘G, ⌘, settings;
  - no browser context menu;
  - a macOS menu that leaves ⌘W to the app.
- **Updates**: the installed app checks GitHub releases at launch, when the window comes
  back to the front (at most every ten minutes) and every hour, and from Settings › About; a
  newer one shows an "Update to x.y.z" pill in the top bar. One click installs and restarts
  the window only. Updates are signed; a dev build never updates.
- **Dev and prod are two apps**: the installed "logit" is prod; `bun run dev` is "logit Dev",
  with its own identifier, data folder (profile `dev`) and host. The owner works on this
  repo from prod.
- **Open source**: public at `nbardavid/logit`, MIT, crediting BrimVeyn/aimux where
  it started (its `desktop/` history is kept).
- **The look**: light, flat, white surfaces (3D only for the few buttons that count, in the
  icon's style), system font, warm neutrals. Motion teaches: a thing that changes place or state
  stays the same thing on screen (it travels, grows out of what opened it, makes room, turns into
  the next), never an effect for its own sake. Never a hatched or
  decorative background: the chat always sits on its plain surface. Dark mode is not done yet.
- **Craft is the product.** Everything clean, square and aligned; every state change smooth,
  with short transitions. `DESIGN.md` holds the bar, the motion table and the states every
  surface needs; read it before any UI work and follow it.
- **One base for everything drawn.** Screens are composed from `src/components/ui/`, the closed
  list in `DESIGN.md` › Components: use what is there; else extend it (with its line in
  `DESIGN.md` and its place in the gallery); never write a second one.
  `src/design-system.test.ts` refuses a copy and names the base to use.

## Hard rules

- No TCP listener of any kind (no web server, no WebSocket). The webview talks to Rust over
  Tauri IPC only; the app talks to its host over a Unix socket in the profile's data folder,
  readable by the user alone.
- The host may dial out to the user's own relay (logit mobile); nothing ever listens.
- UI buttons call explicit host commands that do the real thing; never simulate keystrokes.
- English everywhere: UI, code, commits, docs. The owner chats in French and dictates by
  voice (expect odd words; "n8n" or "Emacs" have meant aimux, the old name).
- bun only, never npm.
- Try things in a dev build or with `LOGIT_PROFILE=gui-dev`: both get their own data folder
  and host, so the owner's real projects and running work stay untouched.
- Commit only when asked, one approval per commit. Pushing needs its own approval. No
  Co-Authored-By line.
- Before calling something done, run the tests, the lint and the formatter, and say plainly
  what you could not check in the running app.

## Checks and trial runs

- Checks: `bun run lint && bun run format && bun test && (cd src-tauri && cargo test)`.
- Touched something that moves: `bun run motion` (WebKit, half a minute) fails when it jumps.
- Build (signs the update archive): `TAURI_SIGNING_PRIVATE_KEY=~/.tauri/aimux-desktop.key bun run build`.
  Launch for a trial:
  `open --env LOGIT_PROFILE=gui-dev src-tauri/target/release/bundle/macos/logit.app`.
- Release: `bun bump patch|minor|major` (semver; builds and signs locally, then commits, tags,
  pushes and publishes the GitHub release with `gh`; no CI).
  Needs the owner's go-ahead like any push.
- **UI is tested in the browser.** `bun run web:dev` (http://localhost:1420) serves the app
  with Tauri IPC mocked by fixture data (`src/dev/`, dev only, never in a build). Check every
  UI change there with the chrome-devtools tools: reach the screen, screenshot it, drive it by
  keyboard and mouse, read the console. Keep the fixtures covering new screens and states.
  Start the server for the check and stop it after.
- The real app (`bun run dev`) is only for what the mock cannot show: the background host,
  real Claude processes, terminals, git on disk, the updater. The owner runs it; hand them
  the command and don't leave long-running processes in the background.
