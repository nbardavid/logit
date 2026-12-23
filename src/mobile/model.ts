// The phone's rules, pure so they are tested apart from the screen: how the list is laid out
// (who needs you first, then each project in sidebar order, Parked last), what the status
// line says, and which tabs a workspace has.
import type { HostChat } from '../app/use-host'
import type { LinkStatus } from './transport'

import { colourWord, workspaceFacts } from '../app/sidebar'
import { parentsOf, type TreeRow, treeRows } from '../app/sidebar-tree'
import {
  byProject,
  type Catalog,
  type Project,
  type Signal,
  strongest,
  type Workspace,
} from '../model/catalog'

export interface ListGroup {
  project: Project
  /** Its rows in tree order, without those that need the user (they lead the list). */
  rows: TreeRow[]
  /** Parked: folded at the foot of the project. */
  parked: TreeRow[]
}

/**
 * "Needs you" first, in sidebar order across projects, then each project's other rows. A row
 * that needs you is not listed twice; a parked one never needs you.
 */
export function listSections(
  catalog: Catalog,
  unread: Readonly<Record<string, boolean>>
): { needs: Workspace[]; groups: ListGroup[] } {
  const parents = parentsOf(catalog)
  const lists = byProject(catalog)
  const asks = (w: Workspace) => w.paused !== true && unread[w.id] === true
  const needs: Workspace[] = []
  const groups = catalog.projects.map((project) => {
    const list = lists[project.id] ?? []
    const active = list.filter((w) => w.paused !== true)
    // Sidebar order: each workspace followed by those it started.
    for (const row of treeRows(active, parents)) if (asks(row.ws)) needs.push(row.ws)
    return {
      parked: treeRows(
        list.filter((w) => w.paused === true),
        parents
      ),
      project,
      rows: treeRows(
        active.filter((w) => !asks(w)),
        parents
      ),
    }
  })
  return { groups, needs }
}

/** What a workspace is called here, as in the sidebar: its name, or its task until it has one. */
export function shownName(ws: Workspace, chats: Catalog['chats']): string {
  return ws.name === colourWord(ws.path) ? (workspaceFacts(ws, chats).task ?? ws.name) : ws.name
}

/** Each workspace's own chats as the host sees them (the list opens no chat). */
export function hostSignals(
  catalog: Catalog,
  host: readonly HostChat[]
): Record<string, Signal | null> {
  const of = (h: HostChat): Signal | null => {
    if (h.waiting) return 'waiting'
    if (h.working) return 'working'
    return h.unread ? 'done' : null
  }
  const out: Record<string, Signal | null> = {}
  for (const w of catalog.workspaces) {
    const own = new Set(catalog.chats.filter((c) => c.workspaceId === w.id).map((c) => c.id))
    out[w.id] = strongest(host.filter((h) => own.has(h.id)).map(of))
  }
  return out
}

/**
 * What a list draws while rows leave it: `now`, with each row of `before` that is gone kept
 * after the one it followed, until it has folded away.
 */
export function withLeaving(before: readonly string[], now: readonly string[]): string[] {
  const out = [...now]
  for (const [i, id] of before.entries()) {
    if (out.includes(id)) continue
    const after = before.slice(0, i).findLast((x) => out.includes(x))
    out.splice(after === undefined ? 0 : out.indexOf(after) + 1, 0, id)
  }
  return out
}

const CATALOG = 'logit.phone.catalog'
const NOTHING: Catalog = { chats: [], projects: [], workspaces: [] }

/** The list as this phone last saw it: drawn at once at launch, before the Mac answers. */
export function keptCatalog(): Catalog {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(CATALOG) ?? 'null')
    return typeof kept === 'object' && kept !== null ? { ...NOTHING, ...kept } : NOTHING
  } catch {
    return NOTHING
  }
}

/** Kept for the next launch; `null` (this phone was removed) forgets it. */
export function keepCatalog(catalog: Catalog | null) {
  try {
    if (catalog === null) localStorage.removeItem(CATALOG)
    else localStorage.setItem(CATALOG, JSON.stringify(catalog))
  } catch {
    // Refused or full: the next launch waits for the Mac.
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const two = (n: number) => String(n).padStart(2, '0')

/** `14:02` today, `3 Dec, 09:05` another day. */
export function clockLabel(at: number, now: number): string {
  const d = new Date(at)
  const n = new Date(now)
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`
  const today =
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  return today ? time : `${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}`
}

export interface StatusLine {
  text: string
  /** Offline: the list is the last one known, read only. */
  stale: boolean
}

/** The line under the header while the Mac can't be reached; null while all is well. */
export function statusLine(status: LinkStatus, now: number, network = true): StatusLine | null {
  if (!network) return { stale: true, text: 'No internet connection' }
  if (status === 'online' || status === 'unpaired') return null
  if (status === 'connecting') return { stale: false, text: 'Connecting to your Mac…' }
  const since = status.offline === null ? '' : ` since ${clockLabel(status.offline, now)}`
  return { stale: true, text: `Mac unreachable${since}` }
}

export interface Tab {
  /** `report`, `chat:<id>`, or `chat:new` for a workspace with no chat yet. */
  id: string
  label: string
}

/** Report first when the page exists, as on the desktop; then each chat (one reads "Chat"). */
export function workspaceTabs(
  hasReport: boolean,
  chats: readonly { id: string; title: string }[]
): Tab[] {
  const chatTabs =
    chats.length === 0
      ? [{ id: 'chat:new', label: 'Chat' }]
      : chats.map((c) => ({ id: `chat:${c.id}`, label: chats.length === 1 ? 'Chat' : c.title }))
  return hasReport ? [{ id: 'report', label: 'Report' }, ...chatTabs] : chatTabs
}

/** The chat that waits on an answer (its question is asked only there), else the first tab. */
export function firstTab(tabs: readonly Tab[], waitingChat: string | null): string {
  const waiting = tabs.find((t) => t.id === `chat:${waitingChat}`)
  return (waiting ?? tabs[0])?.id ?? 'chat:new'
}

/** iPhone, iPad (which says Macintosh but has touch). */
export function isIos(ua: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)
}

/**
 * The Home Screen steps come first only in Safari on an iPhone or iPad, outside the installed
 * app: there the installed app's storage is its own. Android's Chrome shares it with the
 * installed app, so it pairs at once.
 */
export function homeScreenFirst(ua: string, touchPoints: number, standalone: boolean): boolean {
  return isIos(ua, touchPoints) && !standalone
}

/**
 * Whether this page may ask for notifications: anywhere but in Safari on iOS outside the
 * installed app (Android's Chrome pushes from a plain tab too).
 */
export function pushAllowed(ios: boolean, standalone: boolean): boolean {
  return standalone || !ios
}

/** Whether to show Chrome's "Install logit": an offer was made, outside the installed app. */
export const showInstall = (offered: boolean, standalone: boolean) => offered && !standalone

/**
 * What a page opened from the Mac's code (`#p=…`) does: pair at once, or, in Safari on an
 * iPhone, only show the Home Screen steps (the installed app keeps its own storage, so a
 * pairing made in Safari would spend the code for nothing). `none` without a code.
 */
export function codeStep(hash: string, wantsInstall: boolean): 'pair' | 'install' | 'none' {
  if (!hash.startsWith('#p=')) return 'none'
  return wantsInstall ? 'install' : 'pair'
}

/** Opened from the home screen, not in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches
}
