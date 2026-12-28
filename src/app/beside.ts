// What shows beside the chat, and why: one thing at a time, which comes when it has something
// to say. A page stays while the work goes on; an error or a PR goes once it is dealt with. The facts in, what shows out: pure, so every rule is tested
// apart from the screen. use-beside.ts gathers the facts and keeps what the user opened or closed.
import { perObject } from '@/lib/per-object'

import type { ChatState, Turn } from '../chat/model'
import type { Artifact } from '../model/catalog'
import type { Report } from '../model/report'

import { BROWSER_TOOL, isLocal, isPointCall } from '../chat/agent-browser'
import { artifactUrl } from '../chat/artifacts'
import { relayIn } from '../chat/relay'
import { REPORT_TOOL } from '../chat/reports'
import { isBrowser, pageFor, type PanelView } from './browser-tabs'

/** The moments that bring something, the most important first. */
export type Why = 'question' | 'broken' | 'pr' | 'result' | 'show'

/** `servers`: the dock's Servers pane alone, on the app that failed. */
export type BesideView = PanelView | 'servers'

export interface Moment {
  why: Why
  /** Closed by the user, a key never comes back by itself. */
  key: string
  view: BesideView
  /** On the task's page: the section it is about. */
  section?: 'plan' | 'result'
}

/** What the agent put in front of the user since their last message or answer. */
export type Shown =
  | { kind: 'point'; url: string | null }
  | { kind: 'artifact'; url: string }
  | { kind: 'report' }

/** What the rule reads of the chat on screen, small enough to compare on each line it gets. */
export interface ChatFacts {
  /** The agent is at it: not waiting on an answer, not done. */
  working: boolean
  /** Its last turn went to its end (not stopped by the user). */
  finished: boolean
  /** The question it waits on (AskUserQuestion's request), or null. */
  question: string | null
  /**
   * The stretch since the user's last message or answer, named by its first tool call (the same
   * after a restart); null when it called none.
   */
  since: string | null
  /** The last thing it showed in that stretch. */
  shown: Shown | null
  /** Whether it wrote its page in that stretch. */
  reported: boolean
  /** The address of the local page it last worked in there. */
  worked: string | null
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A message of the user's: not a note of the app's, nor a `!` command. */
const isMessage = (t: Turn) =>
  t.role === 'user' &&
  t.blocks.some((b) => b.kind === 'text' || b.kind === 'command' || b.kind === 'image')

export const chatFacts = perObject(factsOf)

function factsOf(state: Pick<ChatState, 'turns' | 'pending' | 'queued' | 'status'>): ChatFacts {
  const asked = state.pending.find((p) => p.toolName === 'AskUserQuestion')
  const facts: ChatFacts = {
    finished: false,
    question: asked?.requestId ?? null,
    reported: false,
    shown: null,
    since: null,
    worked: null,
    working: asked === undefined && (state.status === 'working' || state.status === 'starting'),
  }
  // A message waiting its turn is the user's next one: what came before it is over.
  if (state.queued.some((t) => relayIn(t) === null)) return facts
  // The page a call without an address is about: the last one named before it.
  let at: string | null = null
  const start = state.turns.findLastIndex(isMessage)
  for (const [i, turn] of state.turns.entries()) {
    for (const b of turn.blocks) {
      if (b.kind !== 'tool') continue
      const failed = b.result?.isError === true
      const point = isPointCall(b)
      const drove = b.name === BROWSER_TOOL && !failed
      if (point || drove) at = str(b.input.url) || at
      if (i <= start) continue
      if (b.name === 'AskUserQuestion' && b.result !== undefined) {
        // Answered: a new stretch starts.
        Object.assign(facts, { reported: false, shown: null, since: null, worked: null })
        continue
      }
      facts.since ??= b.id
      if (point) facts.shown = { kind: 'point', url: at }
      if ((point || drove) && at !== null && isLocal(at)) facts.worked = at
      if (b.result === undefined || failed) continue
      if (b.name === REPORT_TOOL) {
        facts.reported = true
        facts.shown = { kind: 'report' }
      }
      const url = b.name === 'Artifact' ? artifactUrl(b.result.text) : null
      if (url !== null) facts.shown = { kind: 'artifact', url }
    }
  }
  const last = state.turns.at(-1)
  facts.finished =
    !facts.working &&
    asked === undefined &&
    last?.role === 'assistant' &&
    last.end !== undefined &&
    !last.end.stopped
  return facts
}

/** A dev server, as far as the rule reads it. */
export interface ServerFacts {
  name: string
  status: 'queued' | 'starting' | 'ready' | 'failed' | 'stopped'
  port: number | null
  detail: string | null
}

export interface Facts {
  /** The chat on screen; null on a terminal, or with none. */
  chat: ChatFacts | null
  chatId: string
  /** The pages open in the workspace, newest first. */
  pages: readonly Artifact[]
  report: Pick<Report, 'state' | 'sections'> | null
  /** The PR's number once it can be merged, or null. */
  readyPr: number | null
  /** Its PR is merged: the work is over. */
  merged: boolean
  servers: readonly ServerFacts[]
  /** A page of the workspace that broke, and what it said. */
  brokenPage: { url: string; error: string } | null
}

export const sameView = (a: BesideView | null, b: BesideView | null) =>
  a !== null && b !== null && typeof a === 'object' && typeof b === 'object'
    ? a.browser === b.browser
    : a === b

/** The page's server is one of the project's, and it does not run. */
function isDown(url: string, servers: readonly ServerFacts[]): boolean {
  const port = URL.canParse(url) ? new URL(url).port : ''
  const app = servers.find((s) => s.port !== null && String(s.port) === port)
  return app !== undefined && app.status !== 'ready'
}

/** The failure shown (`was`), while its server starts again: fixed is when it runs. */
const restarting = (servers: readonly ServerFacts[], was: Moment | null) =>
  was?.view === 'servers' &&
  servers.some(
    (s) =>
      (s.status === 'queued' || s.status === 'starting') && was.key.startsWith(`broken:${s.name}:`)
  )
    ? was
    : null

/** Every moment true right now, the one to show first; `was` is the one on screen. */
export function momentsOf(f: Facts, was: Moment | null = null): Moment[] {
  const { chat, report } = f
  const has = (s: 'plan' | 'result') => (report?.sections[s]?.length ?? 0) > 0

  const page = (url: string | null): PanelView | null => {
    const at = pageFor(f.pages, f.chatId, undefined, url ?? undefined)
    return at === null || isDown(at, f.servers) ? null : { browser: at }
  }
  /** The page pointed at, or the artifact published, last. */
  const put = (): PanelView | null => {
    if (chat?.shown?.kind === 'point') return page(chat.shown.url)
    if (chat?.shown?.kind !== 'artifact') return null
    const { url } = chat.shown
    return f.pages.some((p) => p.url === url) ? { browser: url } : null
  }
  const worked = () => (chat === null || chat.worked === null ? null : page(chat.worked))

  const list: Moment[] = []
  const add = (why: Why, key: string, view: BesideView | null) => {
    if (view === null) return
    const at = why === 'question' && !(report?.state === 'review' && has('result'))
    const section = at ? 'plan' : 'result'
    list.push({ key, view, why, ...(view === 'report' && has(section) && { section }) })
  }

  if (chat !== null && chat.question !== null) {
    const written =
      chat.reported &&
      (report?.state === 'question' || report?.state === 'review') &&
      (has('plan') || has('result'))
    add('question', `question:${chat.question}`, put() ?? (written ? 'report' : null) ?? worked())
  }

  const down = f.servers.find((s) => s.status === 'failed')
  const again = restarting(f.servers, was)
  if (down) add('broken', `broken:${down.name}:${down.detail ?? ''}`, 'servers')
  else if (again) list.push(again)
  if (f.brokenPage)
    add('broken', `broken:${f.brokenPage.url}:${f.brokenPage.error}`, {
      browser: f.brokenPage.url,
    })

  const pr = () => {
    if (f.readyPr !== null) add('pr', `pr:${f.readyPr}`, 'checks')
  }
  if (chat?.working !== true) pr()

  // What it showed and what it ends on share a key when they are the same page: closed once,
  // it stays closed until the next message.
  const keyOf = (view: PanelView | null) =>
    `${chat?.since ?? ''}:${view !== null && isBrowser(view) ? view.browser : String(view)}`
  if (chat?.finished === true) {
    const review = chat.shown?.kind === 'report' && report?.state === 'review' ? 'report' : null
    const done = chat.reported && has('result') ? 'report' : null
    const view = put() ?? review ?? worked() ?? done
    add('result', keyOf(view), view)
  }
  const shown = put()
  if (chat?.question === null) add('show', keyOf(shown), shown)

  // The user asked for more work: their PR waits behind what this work shows.
  if (chat?.working === true) pr()
  return list
}

/** What the quiet mark says when something could not come. */
export const WAITS: Record<Why, string> = {
  broken: 'Something broke',
  pr: 'The pull request is ready to merge',
  question: 'See what the question is about',
  result: 'Ready to look at',
  show: 'Something to show you',
}

/** What the user is doing: `panel`, something in the panel itself. */
export type Busy = 'no' | 'chat' | 'panel'

export interface Hands {
  busy: Busy
  /** They opened the panel themselves, on this view (null: the list of surfaces). */
  holds: { view: BesideView | null } | null
  /** The last page (or task page) that came by itself in this chat. */
  kept: Moment | null
  /** The keys that were there when they closed the panel. */
  closed: readonly string[]
  /** They just came to this chat: it shows as it stands, whatever they do. */
  arriving: boolean
}

export interface Beside {
  /** What came by itself; null leaves the chat alone (or the user's own surface up). */
  shown: Moment | null
  /** What could not come: said by a quiet mark on the panel's button. */
  mark: Moment | null
}

/**
 * The page the talk is about stays up while the agent goes on, for the user to look at and try,
 * until something else comes, they close it, or the PR is merged.
 */
function stays(f: Facts, kept: Moment | null): Moment | null {
  if (kept === null || f.chat === null || f.merged) return null
  if (kept.view === 'report') return f.report === null ? null : kept
  if (typeof kept.view !== 'object') return null
  const { browser: url } = kept.view
  const at = isLocal(url)
    ? pageFor(f.pages, f.chatId, undefined, url)
    : (f.pages.find((p) => p.url === url)?.url ?? null)
  // At work, the agent restarts its server: the page is back in a moment.
  if (at === null || (!f.chat.working && isDown(at, f.servers))) return null
  return at === url ? kept : { ...kept, view: { browser: at } }
}

/** What shows beside the chat, given what came by itself before (`was`). */
export function beside(facts: Facts, was: Moment | null, hands: Hands): Beside {
  const due = momentsOf(facts, was)
  const { busy, holds } = hands
  if (holds !== null)
    return { mark: due.find((m) => !sameView(m.view, holds.view)) ?? null, shown: null }

  const open = due.filter((m) => !hands.closed.includes(m.key))
  // At work, the agent has the chat's whole room: only what it shows or asks comes. What is
  // already up stays.
  const fits = (m: Moment) =>
    facts.chat?.working !== true ||
    m.why === 'show' ||
    m.why === 'question' ||
    (was !== null && sameView(m.view, was.view))
  const next = open.find(fits) ?? null
  const still = stays(facts, hands.kept)
  const kept = still !== null && !hands.closed.includes(still.key) ? still : null
  const best = next ?? kept
  // Behind a page that only stays, what waits is still said.
  const waits =
    next === null ? (due.find((m) => !sameView(m.view, kept?.view ?? null)) ?? null) : null

  if (hands.arriving || busy === 'no' || (was !== null && best && sameView(best.view, was.view)))
    return { mark: waits, shown: best }
  // Busy: what is up goes once it is over, unless they are in it; what is next waits.
  const over =
    was === null || ![...open, ...(kept ? [kept] : [])].some((m) => sameView(m.view, was.view))
  // What they closed goes at once, though closing it is a click in the panel.
  const shut = was !== null && hands.closed.includes(was.key)
  const shown = shut || (busy === 'chat' && over) ? null : was
  return { mark: next ?? (shown === null || kept !== null ? waits : null), shown }
}
