// The browser preview (`bun run web:dev` opened in a browser): Tauri's IPC answered from
// fixtures, so every screen can be looked at and screenshotted without the app. Loaded by
// main.tsx only in vite dev and only outside Tauri. Query flags reach the states fixtures
// alone cannot:
// - `?empty` no project, `?bare` a project without workspaces, `?heavy` 12 long running chats
//   (start profiling), `?long` long names, many tabs and files (truncation), and coral's report
//   at every limit;
// - `?restart` a host from an older protocol holding work (the restart bar), `?update` a
//   release waiting (the pill),
//   `?fail` a failing call (the error toast: Setup › Write it with a chat), `?question` the
//   busy chat asks two questions (one multi-select) with AskUserQuestion, `?question=long` one
//   question at every limit (long question, long labels and descriptions, four options),
//   `?question=images` options with a picture, `?question=images3` three (a clip, one missing),
//   `?question=images4` four;
// - `?empty-inbox` nothing waiting or unread, and only done reports (⌘0: "Nothing needs
//   you"), `?merged` amber's PR merged (Clean up with a full transcript to crumble),
//   `?artifacts` ten pages on amber (two new), `?no-mcp` no MCP servers for `/mcp` (else one in
//   each state, src/dev/mcp.ts);
// - PR cards (src/dev/pull-requests.ts): `?prs` adds amber a chat "Ship this week's pull
//   requests" linking a PR in every state (#209 is slow, #208 fails, #211 refuses the merge,
//   #202's checks finish 20 s after its first read) and gives teal a report naming them;
//   `?pr-slow` holds every PR read 3 s (the skeleton), `?pr-fail` fails every read (gh signed
//   out), `?pr-merge-fail` refuses every merge (a review is required). Merging walks armed,
//   merging (1.4 s), merged. Merged, a card whose PR is its own workspace's offers Delete
//   workspace: amber's #128 in the `?prs` chat (`?merged` reads it merged; amber has changes,
//   so it asks "Delete anyway"), moss's #418 in its Report tab (no changes: the row leaves), while #206,
//   no workspace's, offers nothing; `?delete-fail` refuses every workspace deletion;
// - task pages (src/dev/reports.ts, atlas's in src/dev/atlas.ts). Without flags: amber mid-
//   progress (working, its chat waiting on a permission, so the state line says so), coral a
//   plan with today beside the mockup while working, violet a page in the old format (loaded
//   as the host maps it), basil blocked, plum done, and in atlas fern just started, cobalt a
//   question, olive screens to review, moss ready with its PR card and what is left.
//   `?no-reports` none, `?report-slow` reads take 1.5 s (`=ms`; the loading state),
//   `?report-fail` every read fails (the error state), `?report-new` amber's page just started
//   (its head only: the empty sections fold), `?report-live` amber's chat fills its page live
//   (5 s in the result's first screen, 9 s in progress moves on and it asks for a review: the
//   mark on the panel's button, the section's wash, no jump), `?report-ask` amber's page asks (AskUserQuestion
//   waiting in its chat), `?report-answered` it was answered, `?report-done` violet finished
//   without a PR, `?report-live-ask` amber's page says it asks, 5 s in, `?merged` amber shipped and merged;
// - the sidebar's needs: twelve workspaces over three projects, their pages in every stop
//   (src/dev/atlas.ts), so rows say Question, To review, PR ready and Blocked; each asks
//   (amber tint, the count by Needs you, ⌘0) until opened, then is seen (kept in localStorage
//   `logit.needs.seen`: clear it to see them all unread again). A page splits the area with
//   its chat (cobalt, olive, amber: the Report tab at half width). violet is parked, folded in
//   pragma-once's Parked group (`?no-parked`: among the others). `?no-atlas` leaves out atlas,
//   the third project, and the chats it adds;
//   `?send-fail` fails every write to a chat (an answer that could not go);
// - sub-workspaces (src/dev/orchestra.ts): amber's chat started coral (working), sage (PR
//   ready) and ochre (a Question, its chat waiting), nested under amber in the sidebar; coral
//   started plum (finished, unread), and coral starts folded on a first visit (localStorage
//   `logit.sidebar.kids-folded`), so its row shows the amber dot and count of what asks below;
// - blocks an agent composes (src/dev/shown.ts): `?show` adds amber a chat "Show me the menu
//   work" drawing every kind with the `show` tool (a PR link that becomes its card, a screen
//   read slowly and one missing, a refused call as a tool error row, a last call in flight that
//   goes through 15 s after the app opens) and gives teal a report made of the agent's blocks;
//   `?browser` adds amber a chat "Check the pay button" whose agent works by itself in the
//   Browser (src/dev/agent-browser.ts): it opens a page, reads, clicks and points;
//   `?beside` every moment that brings something beside the chat, one after the other in a
//   workspace of its own (src/dev/beside-tour.ts, about two minutes): it works, shows, asks,
//   finishes, a page then a server breaks, a PR is ready. The user's part plays by itself, or
//   do it sooner: send, answer, merge. Type or scroll up to see it hold back;
//   `&chrome` draws that page as Chrome sends it, `&chrome=fail` when it does not open
//   (src/dev/chrome-page.ts; its agent's steps need the frame, so they fail there), where
//   ⌘ or the bar's button takes an element into the prompt;
//   `?relay` agents writing to each other, in jade (src/dev/relay.ts): Claude's chat and the Codex
//   one beside it; a prompt sent to Claude plays an exchange live. `?relay=queue` Codex works,
//   a message waiting, `?relay=long` messages at their limits;
//   `?mobile=none|pairing|phones` Settings › Mobile: no relay (default), a relay and no phone
//   (pairing shows a code, a phone scans it 8 s later), a relay and two phones (src/dev/mobile.ts);
// - `?motion` two workspaces with a long, heavy past (src/dev/motion.ts) and `window.motion(chat,
//   line)`, the host saying any line on cue: what `bun run motion` plays (scripts/motion.ts);
// - `?gallery` shows the UI primitives and `?blocks` every report block (src/dev/blocks.tsx)
//   instead of the app.
// Replies stream in over about two seconds; every other one asks to run a tool first. Stage,
// discard, push and merge change what the panel shows. A setup run takes about eight seconds;
// deleting a workspace with changes (stat tiles' Clean up, teal's menu) is refused, so
// "Delete anyway" shows. basil has no PR and two commits to push.

import { emit } from '@tauri-apps/api/event'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'

import type { Catalog, Project, Workspace } from '../model/catalog'
import type { Report } from '../model/report'
import type { ReportBlock } from '../report/blocks/types'

import { KIDS_FOLDED_KEY } from '../app/sidebar'
import { ACCOUNTS, usage } from './accounts'
import {
  AGENT_CHAT,
  AGENT_HOSTED,
  AGENT_LINES,
  AGENT_RECORD,
  agentAnswered,
  driveFrame,
  playAgent,
} from './agent-browser'
import {
  ATLAS_ASKED,
  ATLAS_HOST_CHATS,
  ATLAS_LINES,
  ATLAS_SESSIONS,
  ATLAS_TRANSCRIPTS,
  atlasReports,
  withAtlas,
} from './atlas'
import { playTour, TOUR_CHAT, TOUR_HOSTED, TOUR_LINES, tourHears, withTour } from './beside-tour'
import { chromePage } from './chrome-page'
import { CODEX_MODELS } from './codex'
import { usageAnswer } from './context-usage'
import { fakeDesktop } from './desktop'
import { fakeArtifacts } from './fake-artifacts'
import {
  assistant,
  asTranscript,
  BRANCHES,
  catalog,
  CONTEXT_OUTPUT,
  diffOf,
  freshChat,
  GIT_BRANCH,
  GIT_STATUS,
  HOST_STATUS,
  HOSTED_LINES,
  INIT_ANSWER,
  interrupted,
  LIVE,
  localOutput,
  LONG_ANSWER,
  LONG_QUESTION_ASK,
  longFixture,
  previewAnswer,
  PRS,
  QUESTION_ASK,
  questionAsk,
  quotaCache,
  SESSIONS,
  SETTINGS,
  SETUP_RUN,
  streamedReply,
  TERMINAL_HISTORY,
  TERMINAL_PROMPT,
  toolAsk,
  toolDone,
  toolResult,
  TRANSCRIPTS,
  turnEnd,
} from './fixtures'
import { setGitFlags } from './git-flags'
import { heavyFixture } from './heavy'
import { mcpAnswer } from './mcp'
import { fakeQr, mobileState } from './mobile'
import { motionFixture } from './motion'
import { KID_HOST_CHATS, kidReports, KIDS_FOLDED, withKids } from './orchestra'
import { phoneChat } from './phone-chat'
import { PR_CHAT, prMergeUrl, prReport, prViewUrl } from './pull-requests'
import { IMAGE_QUESTIONS, IMAGE_QUESTIONS_3, IMAGE_QUESTIONS_4 } from './questions'
import { RELAY_CHAT, RELAY_CODEX, RELAY_QUEUED, relayFixture, relayPlay } from './relay'
import { answeredText, liveCalls, REPORT_QUESTION, reportFixtures } from './reports'
import { serverOutput, serversAnswer } from './servers'
import {
  blocksReport,
  SHOWN_CHAT,
  SHOWN_HOSTED,
  SHOWN_LATER,
  SHOWN_LINES,
  shownImage,
} from './shown'
import { codexAccount, codexSignOut, mockSignIn, signedOutReply } from './sign-in'

/** A `Channel` handed over by `invoke`: the mock gets the object itself, not its id. */
interface Channel {
  onmessage: (message: unknown) => void
}

type Args = Record<string, unknown>

const flags = new URLSearchParams(location.search)
const store: Catalog = flags.has('empty')
  ? { chats: [], projects: [], workspaces: [] }
  : withKids(flags.has('no-atlas') ? catalog() : withAtlas(catalog(), Date.now()), Date.now())
if (flags.has('merged'))
  for (const pr of Object.values(PRS)) if (pr.number === 128) pr.state = 'MERGED'
if (flags.has('artifacts')) {
  const first = store.workspaces.find((w) => w.id === 'ws-amber')
  if (first) first.artifacts = fakeArtifacts(10, Date.now())
}
if (flags.has('prs')) {
  store.chats.push(PR_CHAT.record(Date.now()))
  TRANSCRIPTS['session-prs'] = PR_CHAT.transcript()
}
if (flags.has('show')) {
  store.chats.push(SHOWN_CHAT(Date.now()))
  HOSTED_LINES['chat-shown'] = SHOWN_LINES
}
if (flags.has('beside')) {
  Object.assign(store, withTour(store, Date.now()))
  HOSTED_LINES[TOUR_CHAT] = TOUR_LINES
}
if (flags.has('browser')) {
  store.chats.push(AGENT_RECORD(Date.now()))
  HOSTED_LINES[AGENT_CHAT] = AGENT_LINES
}
// violet waits on a client: parked, in pragma-once's folded Parked group (`?no-parked`: not).
if (!flags.has('no-parked'))
  for (const w of store.workspaces) if (w.id === 'ws-violet') w.paused = true
if (flags.has('bare')) store.workspaces = store.workspaces.filter((w) => w.projectId !== 'p-pragma')
// When each chat's last turn moved (store.rs `active_at`): the sidebar's ages differ.
const ACTIVE_AGO: Record<string, number> = {
  'chat-menus': 3 * 60_000,
  'chat-notes': 12 * 60_000,
  'chat-resume': 2 * 3_600_000,
}
for (const c of store.chats) {
  const ago = ACTIVE_AGO[c.id]
  if (ago !== undefined) Object.assign(c, { activeAt: Date.now() - ago })
}
// coral's sub-workspaces start folded, until this viewer unfolds them.
try {
  if (localStorage.getItem(KIDS_FOLDED_KEY) === null)
    localStorage.setItem(KIDS_FOLDED_KEY, JSON.stringify(KIDS_FOLDED))
} catch {
  // Storage refused: every parent shows open.
}
const mobile = mobileState(flags.get('mobile'), Date.now())
let phoneScans = false
let scanTimer: ReturnType<typeof setTimeout> | null = null
const hostList = structuredClone(HOST_STATUS.list)
hostList.chats.unshift(...KID_HOST_CHATS)
if (flags.has('show')) hostList.chats.push(structuredClone(SHOWN_HOSTED))
if (flags.has('beside')) hostList.chats.unshift(structuredClone(TOUR_HOSTED))
if (flags.has('browser')) hostList.chats.push(structuredClone(AGENT_HOSTED))
if (!flags.has('no-atlas') && !flags.has('empty')) {
  hostList.chats.push(...ATLAS_HOST_CHATS)
  Object.assign(HOSTED_LINES, ATLAS_LINES)
  Object.assign(TRANSCRIPTS, ATLAS_TRANSCRIPTS)
  SESSIONS.push(...ATLAS_SESSIONS(Date.now()))
}
if (flags.has('long')) {
  const long = longFixture()
  store.projects.push(long.project)
  store.workspaces.push(long.workspace)
  store.chats.push(...long.chats)
  hostList.terms.push(...long.terms)
  GIT_STATUS[long.path] = long.files
  GIT_BRANCH[long.path] = long.branch
}
if (flags.has('heavy')) {
  const heavy = heavyFixture(12, Number(flags.get('heavy')) || 300)
  store.projects.push(heavy.project)
  store.workspaces.push(...heavy.workspaces)
  store.chats.push(...heavy.chats)
  hostList.chats.push(...heavy.hosted)
  Object.assign(HOSTED_LINES, heavy.lines)
}
if (flags.has('motion')) {
  const motion = motionFixture(Date.now(), Number(flags.get('motion')) || 40)
  store.projects.push(motion.project)
  store.workspaces.push(...motion.workspaces)
  store.chats.push(...motion.chats)
  hostList.chats.push(...motion.hosted)
  Object.assign(HOSTED_LINES, motion.lines)
  // The host says `line` in a chat, when the script driving the page wants it to.
  Object.assign(window, { motion: (id: string, line: string) => chats.get(id)?.onmessage(line) })
}
if (flags.has('relay')) {
  const relay = relayFixture(Date.now(), flags.get('relay'))
  store.workspaces.unshift(relay.workspace)
  store.chats.unshift(...relay.chats)
  hostList.chats.push(...relay.hosted)
  Object.assign(HOSTED_LINES, relay.lines)
}
if (flags.has('empty-inbox')) {
  for (const c of hostList.chats) Object.assign(c, { unread: false, waiting: false })
}
const chats = new Map<string, Channel>()
/** The session each started chat resumed, if any, and the model it was started on. */
const resumes = new Map<string, string | null>()
const startModels = new Map<string, string>()
const terms = new Map<string, Channel>()
/** Each project's run command, once set here. */
const RUN_OUTPUT =
  '$ bun run dev\r\n\r\n  \x1b[32mVITE\x1b[0m v7.1.2  ready in 412 ms\r\n\r\n  ➜  Local:   \x1b[36mhttp://localhost:1420/\x1b[0m\r\n'
const unknown = new Set<string>()

/** After the call resolves, as the host's lines arrive. */
const later = (channel: Channel | undefined, messages: unknown[]) =>
  setTimeout(() => {
    for (const m of messages) channel?.onmessage(m)
  }, 30)

/** A chat's lines still to come, so an interrupt can cut them short. */
const timers = new Map<string, ReturnType<typeof setTimeout>[]>()
/** A permission the preview's Claude waits on: the tool it asked for. */
const asked = new Map<string, { chatId: string; toolId: string; prompt: string }>()
// The fixtures' own pending permissions.
if (!flags.has('empty-inbox'))
  asked.set('perm-tests', { chatId: 'chat-menus', prompt: 'the tests', toolId: 'tool-test' })
const REPORT_ASK = flags.has('report-ask') || flags.has('report-answered')
/** amber's chat reports, then asks the report's question; answered or still waiting. */
function reportAskLines(): string[] {
  const ask = [
    assistant('m-report', [
      {
        id: 'tool-report',
        input: { state: 'question' },
        name: 'mcp__logit__report',
        type: 'tool_use',
      },
    ]),
    toolResult('tool-report', 'Saved on the task’s page (question; set the head).'),
    assistant('m-report-ask', [
      {
        id: 'tool-report-ask',
        input: { questions: [REPORT_QUESTION] },
        name: 'AskUserQuestion',
        type: 'tool_use',
      },
    ]),
  ]
  if (flags.has('report-answered'))
    return [
      ...ask,
      toolResult(
        'tool-report-ask',
        answeredText({ [REPORT_QUESTION.question]: REPORT_QUESTION.options[0]?.label ?? '' })
      ),
    ]
  return [
    ...ask,
    JSON.stringify({
      request: {
        input: { questions: [REPORT_QUESTION] },
        permission_suggestions: [],
        subtype: 'can_use_tool',
        tool_name: 'AskUserQuestion',
        tool_use_id: 'tool-report-ask',
      },
      request_id: 'perm-report-ask',
      type: 'control_request',
    }),
  ]
}
/** What `?question` asks, by its value. */
const questionLines = () => {
  const which = flags.get('question')
  if (which === 'long') return LONG_QUESTION_ASK
  if (which === 'images') return questionAsk(IMAGE_QUESTIONS)
  if (which === 'images4') return questionAsk(IMAGE_QUESTIONS_4)
  return which === 'images3' ? questionAsk(IMAGE_QUESTIONS_3) : QUESTION_ASK
}

/** What the host replays of a chat; `?empty-inbox` leaves every ask out, `?question` and
 * `?report-ask` amber's (they put their own in its place). */
const replayOf = (id: string) => {
  const drop =
    flags.has('empty-inbox') || (id === 'chat-menus' && (flags.has('question') || REPORT_ASK))
  const lines = (HOSTED_LINES[id] ?? []).filter(
    (l) => !drop || !l.includes('"subtype":"can_use_tool"')
  )
  // `?question`: the busy chat's ask is AskUserQuestion's, before it goes live.
  if (flags.has('question') && id === 'chat-menus')
    return [...lines.slice(0, -1), ...questionLines(), ...lines.slice(-1)]
  // `?report-ask`, `?report-answered`: it reported, then asked the report's question.
  if (REPORT_ASK && id === 'chat-menus')
    return [...lines.slice(0, -1), ...reportAskLines(), ...lines.slice(-1)]
  return lines
}
if (flags.has('question'))
  asked.set('perm-question', { chatId: 'chat-menus', prompt: 'a question', toolId: 'tool-ask' })
if (flags.has('report-ask'))
  asked.set('perm-report-ask', {
    chatId: 'chat-menus',
    prompt: 'the report question',
    toolId: 'tool-report-ask',
  })
if (!flags.has('no-atlas')) for (const [id, ask] of ATLAS_ASKED) asked.set(id, ask)
let replies = 0

/** Lines spread over `ms`, as Claude writes them. */
function drip(chatId: string, lines: string[], ms = 2000) {
  const channel = chats.get(chatId)
  const list = timers.get(chatId) ?? []
  for (const [i, l] of lines.entries()) {
    list.push(setTimeout(() => channel?.onmessage(l), 120 + (i * ms) / lines.length))
  }
  timers.set(chatId, list)
}

function stop(chatId: string) {
  for (const t of timers.get(chatId) ?? []) clearTimeout(t)
  timers.delete(chatId)
}

/** Chats in a turn (a reply being written, or a question waiting). */
const working = new Set<string>(flags.has('empty-inbox') ? [] : ['chat-menus'])
if (flags.has('show')) working.add('chat-shown')
if (flags.has('browser')) working.add(AGENT_CHAT)

/** `?show`: the last `show` call goes through 15 s after the chat first opens. */
let showing = false
function showLater() {
  if (showing) return
  showing = true
  setTimeout(() => {
    for (const l of SHOWN_LATER) chats.get('chat-shown')?.onmessage(l)
    working.delete('chat-shown')
    // Opened again, the host replays it done.
    HOSTED_LINES['chat-shown'] = [
      ...SHOWN_LINES.slice(0, -1),
      ...SHOWN_LATER,
      ...SHOWN_LINES.slice(-1),
    ]
    const hosted = hostList.chats.find((c) => c.id === 'chat-shown')
    if (hosted) hosted.working = false
  }, 15_000)
}
interface Prompt {
  text: string
  uuid: string
}
/** Prompts sent during a turn: once its result is out, Claude Code takes them all as one. */
const queued = new Map<string, Prompt[]>()
if (flags.get('relay') === 'queue') {
  working.add(RELAY_CODEX)
  queued.set(RELAY_CODEX, RELAY_QUEUED)
}

/** A turn's lines over `ms`, its `result` last; then the next queued prompt starts. */
function turn(chatId: string, lines: string[], ms = 2000) {
  drip(chatId, lines, ms)
  timers.get(chatId)?.push(setTimeout(() => nextTurn(chatId), 160 + ms))
}

function nextTurn(chatId: string) {
  working.delete(chatId)
  const waiting = queued.get(chatId) ?? []
  // Every text prompt goes in together; a command waits for its own turn, after them.
  const command = (p: Prompt) => p.text.startsWith('/')
  const texts = waiting.filter((p) => !command(p))
  const next = texts.length > 0 ? texts : waiting.slice(0, 1)
  queued.set(
    chatId,
    waiting.filter((p) => !next.includes(p))
  )
  if (next.length > 0) answerPrompt(chatId, next)
}

/** What Claude Code says as it starts a prompt. */
const startedLine = (p: Prompt) =>
  JSON.stringify({ command_uuid: p.uuid, state: 'started', type: 'command_lifecycle' })

/** The Boat sandboxes stopped from the dock's Boat tab. */
const boatStopped = new Set<string>()

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function createWorkspace(args: Args): Workspace {
  const name = (args.candidates as string[] | undefined)?.[0] ?? 'crimson'
  const project = store.projects.find((p) => p.id === args.projectId)
  const ws: Workspace = {
    base: str(args.base) || 'main',
    branch: `logit/${name}`,
    createdAt: Date.now(),
    id: `ws-${crypto.randomUUID()}`,
    name,
    path: `${project?.path ?? ''}-worktrees/${name}`,
    projectId: str(args.projectId),
    setup: null,
  }
  if (args.boat === true) {
    if (!project?.boat) throw new Error('Boat is off for this project: turn it on in its settings')
    ws.boat = { ...project.boat }
  }
  store.workspaces.push(ws)
  // A fresh worktree: nothing changed, its branch not on the remote yet.
  GIT_STATUS[ws.path] = []
  GIT_BRANCH[ws.path] = { ahead: 0, behind: 0, branch: ws.branch, remote: true, upstream: false }
  return ws
}

/** The window doing what the phone asks (the phone preview): `?mac-closed` refuses. */
function phoneAsk(ask: Args): object {
  if (flags.has('mac-closed'))
    throw new Error("logit's window is closed: ask the user to open logit.")
  const w = store.workspaces.find((x) => x.id === ask.workspaceId)
  const chat = (workspaceId: string, title: string) => {
    const id = `chat-${crypto.randomUUID()}`
    store.chats.push({
      createdAt: Date.now(),
      effort: 'high',
      id,
      model: 'opus',
      sessionId: null,
      title,
      workspaceId,
    })
    return id
  }
  switch (ask.op) {
    case 'workspace_create': {
      const made = createWorkspace({ ...ask, candidates: ['crimson'] })
      made.name = str(ask.prompt).split(/\s+/).slice(0, 4).join(' ')
      return {
        branch: made.branch,
        chatId: chat(made.id, made.name),
        images: Array.isArray(ask.images) ? ask.images.length : 0,
        name: made.name,
        path: made.path,
      }
    }
    case 'workspace_remove':
      return handle('workspace_remove', { force: ask.force, id: ask.workspaceId }) ?? {}
    case 'workspace_rename':
      handle('workspace_rename', { id: ask.workspaceId, name: ask.name })
      return {}
    case 'workspace_pause':
      handle('workspace_pause', { id: ask.workspaceId, paused: ask.paused })
      return {}
    case 'chat_new':
    case 'ask_for_pr':
      if (!w) throw new Error('That workspace is gone.')
      return { chatId: chat(w.id, ask.op === 'chat_new' ? 'New chat' : 'Open the PR') }
    default:
      throw new Error('not available on the phone')
  }
}

const MODEL_NAMES = new Map(
  (INIT_ANSWER.models as { value: string; displayName: string }[]).map((m) => [
    m.value,
    m.displayName.replace(/\s*\(recommended\)$/i, ''),
  ])
)

function answerPrompt(chatId: string, prompts: Prompt[]) {
  if (working.has(chatId)) {
    queued.set(chatId, [...(queued.get(chatId) ?? []), ...prompts])
    return
  }
  working.add(chatId)
  later(chats.get(chatId), prompts.map(startedLine))
  const text = prompts.map((p) => p.text).join('\n\n')
  const out = signedOutReply(startModels.get(chatId)?.startsWith('codex:') === true)
  if (out !== null && !text.startsWith('/')) return turn(chatId, out, 600)
  if (chatId === RELAY_CHAT && !text.startsWith('/')) {
    const lines = relayPlay()
    for (const { at, chat, line } of lines) setTimeout(() => chats.get(chat)?.onmessage(line), at)
    setTimeout(() => nextTurn(chatId), (lines.at(-1)?.at ?? 0) + 50)
    return
  }
  const model = /^\/model\s+(\S+)/.exec(text)?.[1]
  const effort = /^\/effort\s+(\S+)/.exec(text)?.[1]
  if (model !== undefined) {
    turn(chatId, localOutput(`Set model to ${MODEL_NAMES.get(model) ?? model}`), 100)
  } else if (effort !== undefined) {
    turn(chatId, localOutput(`Set effort level to ${effort}`), 100)
  } else if (text.trim() === '/context') {
    turn(chatId, localOutput(CONTEXT_OUTPUT), 100)
  } else if (flags.has('writing')) {
    // Twenty seconds of it, about thirty pieces a second.
    const lines = streamedReply(`m-${crypto.randomUUID()}`, LONG_ANSWER, 600)
    turn(chatId, [...lines, turnEnd()], 20_000)
  } else if (replies++ % 2 === 1) {
    // Every other prompt: a tool first, and its permission.
    const requestId = `perm-${crypto.randomUUID()}`
    const toolId = `tool-${crypto.randomUUID()}`
    asked.set(requestId, { chatId, prompt: text, toolId })
    drip(chatId, toolAsk(`m-${crypto.randomUUID()}`, toolId, requestId, text), 1200)
  } else {
    turn(chatId, [...streamedReply(`m-${crypto.randomUUID()}`, previewAnswer(text)), turnEnd()])
  }
}

function chatSend(args: Args) {
  const id = str(args.id)
  const message = JSON.parse(str(args.line)) as {
    type?: string
    uuid?: string
    request_id?: string
    request?: { subtype?: string }
    message?: { content?: { type?: string; text?: string }[] }
    response?: {
      request_id?: string
      response?: { behavior?: string; updatedInput?: { answers?: Record<string, string> } }
    }
  }
  const channel = chats.get(id)
  const mcp =
    message.type === 'control_request'
      ? mcpAnswer(str(message.request_id), message.request ?? {})
      : null
  if (mcp) setTimeout(() => channel?.onmessage(mcp.line), mcp.delay)
  else if (message.type === 'control_request' && message.request?.subtype === 'initialize')
    later(channel, [...freshChat(id, resumes.get(id) ?? null, startModels.get(id)), LIVE])
  else if (message.type === 'control_request' && message.request?.subtype === 'get_context_usage')
    later(channel, [usageAnswer(str(message.request_id))])
  else if (message.type === 'bash_command') {
    // Claude Code's bash mode: the command echoed, then what it printed.
    const command = str((message as { command?: unknown }).command)
    const row = (content: string) =>
      JSON.stringify({ isReplay: true, message: { content, role: 'user' }, type: 'user' })
    const failed = /^(false|exit 1)\b/.test(command)
    later(channel, [
      row(`<bash-input>${command}</bash-input>`),
      row(
        `<bash-stdout>${failed ? '' : `(Preview) No shell runs in the browser; this stands in for \`${command}\`.\nsecond line`}</bash-stdout><bash-stderr>${failed ? 'command failed' : ''}</bash-stderr><bash-exit-code>${failed ? 1 : 0}</bash-exit-code>`
      ),
    ])
  } else if (
    message.type === 'user' &&
    (message as { shouldQuery?: unknown }).shouldQuery === false
  ) {
    // Added to the conversation without a turn: Claude only says so.
    later(channel, [
      JSON.stringify({ num_turns: 0, result: '', subtype: 'success', type: 'result' }),
    ])
  } else if (
    message.type === 'control_request' &&
    message.request?.subtype === 'cancel_async_message'
  ) {
    // Claude lets go of a prompt it hasn't started.
    const uuid = str((message.request as { message_uuid?: unknown }).message_uuid)
    const waiting = queued.get(id) ?? []
    const cancelled = waiting.some((p) => p.uuid === uuid)
    queued.set(
      id,
      waiting.filter((p) => p.uuid !== uuid)
    )
    later(channel, [
      JSON.stringify({
        response: { request_id: message.request_id, response: { cancelled }, subtype: 'success' },
        type: 'control_response',
      }),
    ])
  } else if (message.type === 'control_request' && message.request?.subtype === 'stop_task') {
    const taskId = str((message.request as { task_id?: unknown }).task_id)
    later(channel, [
      JSON.stringify({
        status: 'stopped',
        subtype: 'task_notification',
        task_id: taskId,
        type: 'system',
      }),
    ])
  } else if (message.type === 'control_request' && message.request?.subtype === 'interrupt') {
    const busy = working.has(id)
    stop(id)
    for (const [key, a] of asked) if (a.chatId === id) asked.delete(key)
    // Esc ends the turn; what was queued behind it still runs. With nothing running,
    // Claude only acknowledges it.
    const [ack, end] = interrupted(str(message.request_id))
    if (busy) turn(id, [ack ?? '', end ?? ''], 4000)
    else later(channel, [ack])
  } else if (message.type === 'control_response' && id === TOUR_CHAT) {
    const answers = message.response?.response?.updatedInput?.answers ?? {}
    tourHears(Object.values(answers).join(', ') || 'No answer')
  } else if (message.type === 'control_response') {
    const requestId = str(message.response?.request_id)
    const ask = asked.get(requestId)
    if (!ask) return
    asked.delete(requestId)
    const allowed = message.response?.response?.behavior === 'allow'
    const answers = message.response?.response?.updatedInput?.answers
    let after = allowed ? 'The tests pass: 86 of 86.' : 'Understood, I will not run them.'
    if (answers) after = `Going with ${Object.values(answers).join('; ')}.`
    turn(id, [
      // AskUserQuestion's answer, as Claude Code words it.
      allowed && answers
        ? toolResult(ask.toolId, answeredText(answers))
        : toolDone(ask.toolId, allowed),
      ...streamedReply(`m-${crypto.randomUUID()}`, after),
      turnEnd(0.0031, 4200),
    ])
  } else if (message.type === 'user') {
    // Pasted images come before the words.
    const text =
      message.message?.content?.find((part) => part.type === 'text')?.text ??
      'What is in this image?'
    if (id === TOUR_CHAT) {
      tourHears(text)
      later(channel, [startedLine({ text, uuid: message.uuid ?? '' })])
      return
    }
    answerPrompt(id, [{ text, uuid: message.uuid ?? crypto.randomUUID() }])
  }
}

/** The transcript Claude Code keeps of a session: a fixture's, or what its host replays. */
function history(sessionId: string): string[] {
  const own = TRANSCRIPTS[sessionId]
  if (own) return own
  const chat = store.chats.find((c) => c.sessionId === sessionId)
  return asTranscript(HOSTED_LINES[chat?.id ?? ''] ?? [])
}

/** `?report-slow=6000` holds the reads that long (1.5 s by default). */
const SLOW_MS = Number(flags.get('report-slow')) || 1500

/** Each workspace's latest report, as the host keeps it; `?empty-inbox` keeps the done ones. */
const reports: Record<string, Report> = flags.has('no-reports')
  ? {}
  : Object.fromEntries(
      Object.entries({
        ...reportFixtures(Date.now(), flags),
        ...(flags.has('no-atlas') ? {} : atlasReports(Date.now())),
        ...kidReports(Date.now()),
        ...(flags.has('prs') ? { 'ws-teal': prReport(Date.now()) } : {}),
        ...(flags.has('show') ? { 'ws-teal': blocksReport(Date.now()) } : {}),
      }).filter(([, r]) => !flags.has('empty-inbox') || r.state === 'done')
    )

/** `report_get`: the workspace's report, slowly or failing when the flags ask. */
async function reportGet(workspace: string) {
  if (flags.has('report-slow') || flags.has('report-fail'))
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
  if (flags.has('report-fail')) throw new Error('The host did not answer (report_get timed out).')
  return structuredClone(reports[workspace] ?? null)
}

/** `report_list`: every workspace's page, newest first, without its images (as the host). */
async function reportList() {
  if (flags.has('report-slow') || flags.has('report-fail'))
    await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
  if (flags.has('report-fail')) throw new Error('The host did not answer (report_list timed out).')
  const bare = (blocks: ReportBlock[] | undefined) =>
    blocks?.map((b) =>
      b.kind === 'screens' ? { ...b, steps: b.steps.map((st) => ({ caption: st.caption })) } : b
    )
  return Object.values(reports)
    .filter((r) => store.workspaces.some((w) => w.id === r.workspaceId))
    .toSorted((a, b) => b.at - a.at)
    .map((r) => {
      const s = r.sections
      const sections: Report['sections'] = { left: s.left, progress: s.progress }
      for (const name of ['ticket', 'understood', 'plan', 'result'] as const)
        if (s[name] !== undefined) sections[name] = bare(s[name])
      return { ...r, sections }
    })
}

/** `?report-live`, `?report-live-ask`: amber's chat calls `report` as it goes; the host keeps
 * each call merged into its page. */
if (flags.has('report-live') || flags.has('report-live-ask')) {
  for (const call of liveCalls(flags.has('report-live-ask'))) {
    setTimeout(() => {
      const was = reports['ws-amber']
      if (was === undefined) return
      const page = call.page(was, Date.now())
      reports['ws-amber'] = page
      const toolId = `toolu-report-${Date.now()}`
      later(chats.get('chat-menus'), [
        assistant(`m-${toolId}`, [
          { id: toolId, input: call.input, name: 'mcp__logit__report', type: 'tool_use' },
        ]),
        toolResult(toolId, `Saved on the task’s page (${page.state}).`),
      ])
    }, call.in)
  }
}

function handle(cmd: string, args: Args): unknown {
  const path = str(args.path)
  if (cmd.startsWith('servers_') || cmd === 'set_servers_config') return serversAnswer(cmd, args)
  switch (cmd) {
    case 'catalog':
      return structuredClone(store)
    case 'report_get':
      return reportGet(str(args.workspace))
    case 'report_list':
      return reportList()
    case 'shown_image':
      return shownImage(str(args.cwd), str(args.path))
    case 'host_status':
      return { list: hostList, protocolOk: !flags.has('restart') }
    case 'claude_models':
      return JSON.stringify(INIT_ANSWER)
    case 'assistant_sign_in':
      return mockSignIn(str(args.provider))
    case 'codex_account':
      return codexAccount()
    case 'codex_sign_out':
      return codexSignOut()
    case 'codex_models':
      // `?no-codex`: the Codex CLI is not installed.
      if (flags.has('no-codex')) throw new Error('codex: No such file or directory')
      return JSON.stringify(CODEX_MODELS)
    case 'chat_history':
      // Raw bytes, as the app sends them.
      return new TextEncoder().encode(history(str(args.sessionId)).join('\n')).buffer
    case 'phone_chat': {
      const id = str(args.id)
      if (args.onLine !== null) chats.set(id, args.onLine as Channel)
      return phoneChat(args, hostList.chats, history(str(args.sessionId)), replayOf(id))
    }
    case 'chat_open': {
      const channel = args.onLine as Channel
      chats.set(str(args.id), channel)
      const start = args.start as { resume?: string | null; model?: string } | null
      resumes.set(str(args.id), start?.resume ?? null)
      startModels.set(str(args.id), start?.model ?? '')
      if (args.start === null) later(channel, replayOf(str(args.id)))
      if (args.start === null && args.id === 'chat-shown' && working.has('chat-shown')) showLater()
      if (args.start === null && args.id === AGENT_CHAT)
        void playAgent(
          (l) => chats.get(AGENT_CHAT)?.onmessage(l),
          () => {
            working.delete(AGENT_CHAT)
            const hosted = hostList.chats.find((c) => c.id === AGENT_CHAT)
            if (hosted) hosted.working = false
          }
        )
      if (args.start === null && args.id === TOUR_CHAT)
        void playTour(hostList.chats, reports, (l) => chats.get(TOUR_CHAT)?.onmessage(l))
      return null
    }
    case 'setup_ran': {
      // Kept, as store.rs keeps it: the strip says how the last run ended after a reload.
      const w = store.workspaces.find((x) => x.id === args.workspaceId)
      if (w) w.setup = { exitCode: (args.exitCode as number | null) ?? null, ranAt: Date.now() }
      return null
    }
    case 'chat_send':
      if (flags.has('send-fail')) throw new Error('The host is not answering')
      chatSend(args)
      return null
    case 'chat_save': {
      const chat = args.chat as Catalog['chats'][number]
      store.chats = [...store.chats.filter((c) => c.id !== chat.id), chat]
      return null
    }
    case 'chat_forget':
      store.chats = store.chats.filter((c) => c.id !== args.id)
      return null
    case 'artifact_add': {
      const w = store.workspaces.find((x) => x.id === args.workspaceId)
      if (!w) throw new Error('unknown workspace')
      const list = (w.artifacts ??= [])
      const known = list.find((x) => x.url === args.url)
      const title = str(args.title)
      if (!known) list.push({ at: Date.now(), chatId: str(args.chatId), title, url: str(args.url) })
      else {
        if (title) known.title = title
        if (args.live === true) Object.assign(known, { at: Date.now(), closed: false })
      }
      return null
    }
    case 'artifact_close':
    case 'artifact_seen': {
      const w = store.workspaces.find((x) => x.id === args.workspaceId)
      if (!w) throw new Error('unknown workspace')
      for (const x of w.artifacts ?? []) {
        if (x.url !== args.url) continue
        if (cmd === 'artifact_close') x.closed = true
        else x.seenAt = Date.now()
      }
      return null
    }
    case 'term_open': {
      const channel = args.onData as Channel
      terms.set(str(args.id), channel)
      const start = args.start as { command?: string | null; tag?: string | null } | null
      if (str(args.id).startsWith('srv-')) {
        later(channel, [serverOutput(str(args.id))])
      } else if (start?.tag === 'run') {
        // A dev server: it says where it listens, and keeps running.
        later(channel, [RUN_OUTPUT])
      } else if (typeof start?.command === 'string') {
        // A setup script: it prints as it goes, and ends after a while.
        const exit = args.onExit as Channel
        for (const [i, l] of SETUP_RUN.entries()) {
          setTimeout(() => channel.onmessage(l), 400 + i * 1200)
        }
        setTimeout(() => exit.onmessage(0), 400 + SETUP_RUN.length * 1200)
      } else later(channel, [args.start === null ? TERMINAL_HISTORY : TERMINAL_PROMPT])
      return null
    }
    case 'term_write': {
      const data = str(args.data)
      terms.get(str(args.id))?.onmessage(data === '\r' ? `\r\n${TERMINAL_PROMPT}` : data)
      return null
    }
    case 'workspace_create':
      return createWorkspace(args)
    case 'phone_ask':
      return phoneAsk(args.ask as Args)
    case 'workspace_remove': {
      if (flags.has('delete-fail'))
        throw new Error('fatal: cannot remove a locked working tree, lock reason: in use')
      // As git does: a worktree with changes is removed only by force.
      const w = store.workspaces.find((x) => x.id === args.id)
      if (w && args.force !== true && (GIT_STATUS[w.path] ?? []).length > 0) {
        throw new Error(
          `fatal: '${w.path}' contains modified or untracked files, use --force to delete it`
        )
      }
      store.workspaces = store.workspaces.filter((x) => x.id !== args.id)
      return null
    }
    case 'workspace_rename': {
      const w = store.workspaces.find((x) => x.id === args.id)
      if (!w) throw new Error('unknown workspace')
      w.name = str(args.name).trim() || w.path.slice(w.path.lastIndexOf('/') + 1)
      return structuredClone(w)
    }
    case 'workspace_autoname': {
      // As Claude would: a title from the prompt's first words, a branch after it.
      const w = store.workspaces.find((x) => x.id === args.id)
      const words = str(args.prompt).split(/\s+/).filter(Boolean).slice(0, 2)
      if (!w || words.length === 0) return null
      w.name = words.join(' ')
      w.branch = `feat/${words
        .join('-')
        .toLowerCase()
        .replaceAll(/[^a-z0-9-]/g, '')}`
      return structuredClone(w)
    }
    case 'workspace_pause': {
      const w = store.workspaces.find((x) => x.id === args.id)
      if (!w) throw new Error('unknown workspace')
      w.paused = args.paused === true
      return structuredClone(w)
    }
    case 'catalog_reorder': {
      const ids = args.ids as string[]
      const rank = (id: string) => (ids.includes(id) ? ids.indexOf(id) : ids.length)
      store.projects = store.projects.toSorted((a, b) => rank(a.id) - rank(b.id))
      store.workspaces = store.workspaces.toSorted((a, b) => rank(a.id) - rank(b.id))
      return null
    }
    case 'project_update': {
      const project = store.projects.find((p) => p.id === args.id)
      if (project === undefined) throw new Error('unknown project')
      const name = str(args.name).trim()
      project.name = name === '' ? project.path.slice(project.path.lastIndexOf('/') + 1) : name
      project.color = str(args.color).trim() || undefined
      project.icon = str(args.icon).trim() || undefined
      store.projects = [...store.projects]
      return { ...project }
    }
    case 'project_set_boat': {
      const project = store.projects.find((p) => p.id === args.id)
      if (project === undefined) throw new Error('unknown project')
      project.boat = (args.boat as Project['boat']) ?? undefined
      store.projects = [...store.projects]
      return { ...project }
    }
    case 'boat_orgs':
      return [
        { id: null, name: 'Personal' },
        { id: 'team_rain', name: 'RainPath' },
      ]
    case 'boat_info': {
      const stopped = boatStopped.has(str(args.workspaceId))
      return {
        error: null,
        id: 'bx_7f3a9k2q',
        info: {
          memoryGB: 8,
          region: 'Frankfurt',
          startedAt: new Date(Date.now() - (13 * 60 + 40) * 60_000).toISOString(),
          state: stopped ? 'stopped' : 'running',
          type: 'default',
          vcpu: 4,
        },
        ready: true,
        usage: { costUsd: 0.49 },
      }
    }
    case 'boat_stop':
      boatStopped.add(str(args.workspaceId))
      return null
    case 'boat_resume':
      boatStopped.delete(str(args.workspaceId))
      return null
    case 'app_exe':
      return '/Applications/logit.app/Contents/MacOS/logit'
    case 'project_set_accounts': {
      const project = store.projects.find((p) => p.id === args.id)
      if (project === undefined) throw new Error('unknown project')
      const accounts = args.accounts as string[]
      project.accounts = accounts.length === 0 ? undefined : accounts
      store.projects = [...store.projects]
      return { ...project }
    }
    case 'accounts_list':
      return structuredClone(ACCOUNTS)
    case 'account_add':
      // The browser sign-in, as long as a person takes.
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (flags.has('fail')) return reject(new Error('Sign-in did not finish.'))
          const n = ACCOUNTS.length
          const account = { email: `new${n}@example.com`, id: `a-${Date.now()}`, plan: 'pro' }
          ACCOUNTS.push(account)
          resolve(account)
        }, 2500)
      )
    case 'account_remove': {
      const i = ACCOUNTS.findIndex((a) => a.id === args.id)
      if (i > 0) ACCOUNTS.splice(i, 1)
      return null
    }
    case 'mobile_status':
      return structuredClone(mobile)
    case 'mobile_set_relay':
      mobile.relay = str(args.url).trim() === '' ? null : str(args.url).trim()
      return null
    case 'mobile_set_awake':
      mobile.awake = args.on === true
      return null
    case 'mobile_pair':
      if (mobile.relay === null) throw new Error('Set your relay first')
      if (flags.get('mobile') === 'pairing' && !phoneScans) {
        phoneScans = true
        scanTimer = setTimeout(() => {
          mobile.devices.push({
            addedAt: Date.now(),
            id: `ph-${Date.now()}`,
            lastSeen: Date.now(),
            name: 'iPhone 15',
          })
        }, 8000)
      }
      return {
        expiresAt: Date.now() + 5 * 60_000,
        svg: fakeQr(),
        url: `${mobile.relay}/#p=room.key.token`,
      }
    case 'mobile_cancel_pair':
      // The code closed before the phone scanned it: no phone comes.
      if (scanTimer !== null) clearTimeout(scanTimer)
      scanTimer = null
      phoneScans = false
      return null
    case 'mobile_remove':
      mobile.devices = mobile.devices.filter((d) => d.id !== args.id)
      return null
    case 'fetch_claude_usage':
      throw new Error('the preview reads quotas from its cache')
    case 'project_remove':
      store.projects = store.projects.filter((p) => p.id !== args.id)
      return null
    case 'git_status':
      return GIT_STATUS[path] ?? []
    case 'git_branch':
      return GIT_BRANCH[path] ?? null
    case 'pr_view':
      return PRS[path] === undefined ? null : JSON.stringify(PRS[path])
    case 'git_diff':
      return diffOf(path, str(args.file))
    case 'git_stage': {
      const files = args.all === true ? 'all' : (args.files as string[])
      setGitFlags(path, files, { staged: true, unstaged: false, untracked: false })
      return null
    }
    case 'git_unstage': {
      const files = args.all === true ? 'all' : (args.files as string[])
      for (const f of GIT_STATUS[path] ?? []) {
        if (!f.staged || (files !== 'all' && !files.includes(f.path))) continue
        // A file added from nothing goes back to untracked.
        Object.assign(f, f.status === 'A' ? { untracked: true } : { unstaged: true })
        f.staged = false
      }
      return null
    }
    case 'git_discard': {
      const list = GIT_STATUS[path] ?? []
      const f = list.find((x) => x.path === args.file)
      if (f?.staged === true) f.unstaged = false
      else GIT_STATUS[path] = list.filter((x) => x !== f)
      return null
    }
    case 'git_push': {
      const b = GIT_BRANCH[path]
      if (b) Object.assign(b, { ahead: 0, upstream: true })
      return null
    }
    case 'pr_view_url':
      return prViewUrl(str(args.url), flags)
    case 'pr_merge_url':
      return prMergeUrl(str(args.url), flags)
    case 'pr_merge': {
      const pr = PRS[path]
      if (pr) pr.state = 'MERGED'
      return null
    }
    case 'git_branches':
      return BRANCHES
    case 'claude_sessions':
      return SESSIONS
    case 'setup_status':
      return { exists: args.projectId === 'p-logit', path: '.logit/setup.sh' }
    case 'ensure_setup_script':
      if (flags.has('fail')) throw new Error('Could not write .logit/setup.sh: permission denied')
      return `${path}/.logit/setup.sh`
    case 'read_quota_cache':
      return { ...quotaCache(), accounts: { 'a-side': usage(12), 'a-work': usage(100) } }
    case 'read_settings':
      return SETTINGS
    case 'window_ground':
      fakeDesktop(String(args.effect))
      return null
    case 'update_check':
      return flags.has('update') ? '0.3.0' : null
    case 'plugin:opener|open_url':
      // The preview opens no browser: the sign-in lands by itself (src/dev/mcp.ts).
      return null
    case 'plugin:window|is_focused':
      return true
    case 'plugin:app|version':
      return '0.2.2'
    // Fire-and-forget writes: nothing to show for them.
    case 'project_open':
    case 'term_resize':
    case 'term_kill':
    case 'chat_stop':
    case 'plugin:dialog|open':
      return '/Users/dev/Pictures/background.png'
    case 'write_setting': {
      const { id, value } = args as { id: string; value: unknown }
      const settings: Record<string, unknown> = SETTINGS.settings
      if (value === null) delete settings[id]
      else settings[id] = value
      return null
    }
    case 'browser_drive':
      return driveFrame(str(args.id), str(args.url), args.steps as Parameters<typeof driveFrame>[2])
    case 'browser_size':
      void emit('browser-size', { id: args.id, size: args.size })
      return flags.has('chrome') ? chromePage(cmd, args, false) : null
    case 'page_ready':
      return flags.has('chrome')
    case 'page_show':
    case 'page_space':
    case 'page_input':
      return chromePage(cmd, args, flags.get('chrome') === 'fail')
    case 'page_hide':
      return null
    case 'host_answer':
      agentAnswered(args.askId as number, args.result as object)
      return null
    case 'write_quota_cache':
    case 'host_restart':
    // Native pages: the preview draws a stand-in instead.
    case 'browser_show':
    case 'browser_bounds':
    case 'browser_hide':
    case 'browser_hide_all':
    case 'browser_back':
    case 'browser_forward':
    case 'browser_navigate':
    case 'browser_reload':
    case 'browser_close':
    case 'browser_close_many':
      return null
    default:
      if (!unknown.has(cmd)) {
        unknown.add(cmd)
        // oxlint-disable-next-line no-console -- the preview says once what it does not mock
        console.info(`[mock-ipc] ${cmd} is not mocked; it resolves to null.`, args)
      }
      return null
  }
}

mockWindows('main')
mockIPC((cmd, args) => handle(cmd, (args ?? {}) as Args), { shouldMockEvents: true })
