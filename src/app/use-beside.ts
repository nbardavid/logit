// What shows beside the chat right now: gathers what the rule reads (beside.ts), keeps what the
// user opened and closed in each workspace (localStorage), and gives the panel what to draw.
import { useEffect, useState } from 'react'

import type { Report } from '../model/report'
import type { useArtifacts } from './use-artifacts'
import type { ChatTab } from './use-chats'

import { mergeGate, prHeadline, type PullRequest } from '../git/pr'
import {
  beside,
  type BesideView,
  chatFacts,
  type Moment,
  momentsOf,
  sameView,
  WAITS,
} from './beside'
import { browserId, openSurface, type PanelView, type Surface, surfaceOf } from './browser-tabs'
import { storage } from './report-seen'
import { useBusy } from './use-busy'
import { type ServerRun, shortCause } from './use-servers'

/** What the user did with a workspace's panel. */
interface Held {
  /** They opened it: it stays until they close it. */
  open: boolean
  /** They opened it on the servers, over the surfaces, until they pick one. */
  servers: boolean
  /** What was due when they closed it (`Moment.key`), oldest first. */
  closed: string[]
  /** The last page that came by itself, by chat: it stays while the work goes on. */
  kept: Record<string, Moment>
}
const FREE: Held = { closed: [], kept: {}, open: false, servers: false }
const KEY = 'logit.beside'
const CLOSED_KEPT = 20

/** What localStorage holds, or nothing opened nor closed. */
export function readHeld(raw: string | null | undefined): Record<string, Held> {
  try {
    const all: unknown = JSON.parse(raw ?? '{}')
    if (typeof all !== 'object' || all === null) return {}
    return Object.fromEntries(
      Object.entries(all as Record<string, Partial<Held> | null>).map(([id, h]) => [
        id,
        {
          closed: Array.isArray(h?.closed)
            ? h.closed.filter((k) => typeof k === 'string').slice(-CLOSED_KEPT)
            : [],
          kept: Object.fromEntries(
            Object.entries(h?.kept ?? {}).filter(
              ([, m]) => typeof m?.key === 'string' && typeof m.view !== 'undefined'
            )
          ),
          open: h?.open === true,
          servers: h?.servers === true,
        },
      ])
    )
  } catch {
    return {}
  }
}

/** Nothing in the way of a merge the user could press now. */
export const readyPr = (pr: PullRequest | null, ahead: number): number | null => {
  if (pr === null) return null
  const { action, tone } = prHeadline(pr)
  return action === 'merge' && tone === 'ok' && mergeGate(pr, ahead).blocked === null
    ? pr.number
    : null
}

/** Just arrived, for this long once the chat has loaded (its page and servers answer late). */
const ARRIVING_MS = 1000
/** A transcript that never comes holds the arrival no longer than this. */
const LOADING_MS = 5000

const sameMoment = (a: Moment | null, b: Moment | null) =>
  a === b ||
  (a !== null && b !== null && a.key === b.key && a.why === b.why && sameView(a.view, b.view))

export function useBeside(o: {
  workspaceId: string | undefined
  /** The tab on screen: another one is another arrival. */
  tabId: string | undefined
  chat: ChatTab | undefined
  /** The user's own surfaces there, and its pages. */
  artifacts: ReturnType<typeof useArtifacts>
  /** What broke in the pages, by page id. */
  errors: Readonly<Record<string, string>>
  report: Report | null
  pr: PullRequest | null
  /** Commits not pushed yet. */
  ahead: number
  run: ServerRun | undefined
  /** Something of the app's covers the chat (Settings, the composer, ⌘P). */
  covered: boolean
}) {
  const { artifacts, workspaceId: ws } = o
  const pages = artifacts.tabs
  const [held, setHeld] = useState(() => readHeld(storage()?.getItem(KEY)))
  useEffect(() => {
    try {
      storage()?.setItem(KEY, JSON.stringify(held))
    } catch {
      // Full or blocked: it lives in memory until the next launch.
    }
  }, [held])
  const mine = (ws === undefined ? undefined : held[ws]) ?? FREE
  const hands = useBusy()

  const place = `${ws ?? ''}:${o.tabId ?? ''}`
  const [settled, setSettled] = useState<string | null>(null)
  const state = o.chat?.state
  const loaded =
    o.chat === undefined || o.chat.record.sessionId === null || (state?.turns.length ?? 0) > 0
  useEffect(() => {
    const timer = setTimeout(() => setSettled(place), loaded ? ARRIVING_MS : LOADING_MS)
    return () => clearTimeout(timer)
  }, [place, loaded])

  const chatId = o.chat?.record.id ?? ''
  const broken = pages.find(
    (p) =>
      o.errors[browserId(p.url)] !== undefined &&
      (p.url === artifacts.last || (chatId !== '' && p.chatId === chatId))
  )
  const facts = {
    brokenPage: broken ? { error: o.errors[browserId(broken.url)] ?? '', url: broken.url } : null,
    chat: state === undefined ? null : chatFacts(state),
    chatId,
    merged: o.pr?.state === 'Merged',
    pages,
    readyPr: readyPr(o.pr, o.ahead),
    report: o.report,
    servers: (o.run?.apps ?? []).map((a) => ({ ...a, detail: shortCause(a.detail) })),
  }

  // What came by itself, here; another place starts from nothing.
  const [was, setWas] = useState<{ place: string; shown: Moment | null }>({ place, shown: null })
  const own: BesideView | null = mine.servers ? 'servers' : artifacts.view
  const arriving = settled !== place || was.place !== place
  const { mark, shown } = beside(facts, was.place === place ? was.shown : null, {
    arriving,
    busy: hands === 'no' && o.covered ? 'chat' : hands,
    closed: mine.closed,
    holds: mine.open ? { view: own } : null,
    kept: mine.kept[chatId] ?? null,
  })
  // Set while rendering, as derived state: the next answer goes on from this one.
  if (was.place !== place) setSettled(null)
  if (was.place !== place || !sameMoment(was.shown, shown)) setWas({ place, shown })

  const open = ws !== undefined && (mine.open || shown !== null)
  // Leaving, the panel slides away with what it showed, not with what the user left under it.
  const now = { moment: shown, view: shown?.view ?? own, ws }
  const [last, setLast] = useState(now)
  const changed =
    last.ws !== ws || !sameView(last.view, now.view) || !sameMoment(last.moment, now.moment)
  if (changed && (open || last.ws !== ws)) setLast(now)
  const drawn = open || last.ws !== ws ? now : last

  const edit = (id: string, change: (h: Held) => Held) =>
    setHeld((all) => ({ ...all, [id]: change(all[id] ?? FREE) }))
  // A page or the task page is kept for the rest of the work; servers and the PR are not.
  const page = shown?.view === 'report' || typeof shown?.view === 'object'
  if (ws !== undefined && chatId !== '' && page && !sameMoment(mine.kept[chatId] ?? null, shown))
    edit(ws, (h) => ({ ...h, kept: { ...h.kept, [chatId]: shown } }))
  /** The user opened something in a workspace: its panel is theirs. */
  const hold = (id = ws, servers = false) => {
    if (id === undefined) return
    if (id === ws) setSettled(place)
    edit(id, (h) => (h.open && h.servers === servers ? h : { ...h, open: true, servers }))
  }
  /** Theirs, on `view`; what had come by itself stays as a tab. */
  const take = (view: PanelView) => {
    if (shown !== null && shown.view !== 'servers') artifacts.open(surfaceOf(shown.view))
    artifacts.setView(view)
    hold()
  }
  const takeSurface = (surface: Surface) => {
    if (shown !== null && shown.view !== 'servers') artifacts.open(surfaceOf(shown.view))
    artifacts.open(surface)
    hold()
  }
  /** The user closed it: nothing due now comes back for the same reason. */
  const close = () => {
    if (ws === undefined) return
    setSettled(place)
    const due = momentsOf(facts, shown).map((m) => m.key)
    // Kept up while they were in it, after its moment.
    if (shown !== null && !due.includes(shown.key)) due.push(shown.key)
    edit(ws, (h) => ({
      closed: [...h.closed.filter((k) => !due.includes(k)), ...due].slice(-CLOSED_KEPT),
      kept: Object.fromEntries(Object.entries(h.kept).filter(([id]) => id !== chatId)),
      open: false,
      servers: false,
    }))
  }
  const { view } = drawn
  let { surfaces } = artifacts
  if (view === 'servers') surfaces = { ...surfaces, active: null }
  else if (view !== null) surfaces = openSurface(surfaces, surfaceOf(view))
  return {
    /** Just arrived: it is as it stands, nothing slides. */
    arriving,
    close,
    /** Closing a tab: what came by itself goes with its own, and the panel with the last one. */
    closeTab: (surface: Surface) => {
      const itself = shown !== null && shown.view !== 'servers' && surfaceOf(shown.view) === surface
      const alone = artifacts.surfaces.open.every((s) => s === surface)
      artifacts.closeTab(surface)
      if (itself || (shown === null && alone && !mine.servers)) close()
    },
    /** What is due but could not come: with the panel shut, on its button. */
    cue:
      open || mark === null
        ? null
        : ({ text: WAITS[mark.why], tone: mark.why === 'broken' ? 'failing' : 'done' } as const),
    hold,
    /** What is drawn came by itself. */
    itself: drawn.moment !== null,
    /** Where the task's page opens, when it came by itself: on what it came for. */
    landing: drawn.moment?.section ? { at: drawn.moment.section, key: drawn.moment.key } : null,
    open,
    setView: take,
    show: takeSurface,
    /** The tabs as drawn: what came by itself is one of them, without being kept. */
    surfaces,
    /** ⌥⌘B and the top bar's button: shut, or open on what waits, else where they left it. */
    toggle: () => {
      if (open) close()
      else if (mark?.view === 'servers') hold(ws, true)
      else if (mark) take(mark.view)
      else hold()
    },
    view,
    /** With another surface up, on its tab. */
    waits: open && mark !== null && mark.view !== 'servers' ? surfaceOf(mark.view) : null,
  }
}

export type BesideNow = ReturnType<typeof useBeside>
