// The right panel: the surfaces the user opened (Git, PR, Report, Browser) and what each shows.
import type { Artifact } from '../model/catalog'

import { isLocal } from '../chat/agent-browser'

/**
 * What the panel shows: Git's files (`changes`), the PR (`checks`), the Report, or the Browser
 * (`{ browser }` a page, `artifacts` none yet).
 */
export type PanelView = 'changes' | 'checks' | 'artifacts' | 'report' | { browser: string }

export const isBrowser = (view: PanelView | null): view is { browser: string } =>
  typeof view === 'object' && view !== null

/** A surface the panel can hold as a tab, in the order the "Open a surface" list gives them. */
export type Surface = 'git' | 'pr' | 'report' | 'browser'
export const SURFACES: readonly Surface[] = ['git', 'pr', 'report', 'browser']

/** The surfaces open in a workspace's panel, in tab order, and the one on screen. */
export interface Surfaces {
  open: Surface[]
  active: Surface | null
}

export const NO_SURFACES: Surfaces = { active: null, open: [] }

/** The surface a view lives in. */
export function surfaceOf(view: PanelView): Surface {
  if (view === 'changes') return 'git'
  if (view === 'checks') return 'pr'
  if (view === 'report') return 'report'
  return 'browser'
}

/** `surface` on screen: a new tab at the end, or the one already open. */
export function openSurface(s: Surfaces, surface: Surface): Surfaces {
  const open = s.open.includes(surface) ? s.open : [...s.open, surface]
  return s.active === surface && open === s.open ? s : { active: surface, open }
}

/** Closing a tab: the one on screen hands over to its right, else its left, else none. */
export function closeSurface(s: Surfaces, surface: Surface): Surfaces {
  const at = s.open.indexOf(surface)
  if (at < 0) return s
  const open = s.open.filter((x) => x !== surface)
  if (s.active !== surface) return { active: s.active, open }
  return { active: s.open[at + 1] ?? s.open[at - 1] ?? null, open }
}

/** The tabs drawn: the Report only while there is one to read. */
export function shownSurfaces(s: Surfaces, hasReport: boolean): Surfaces {
  if (hasReport || !s.open.includes('report')) return s
  return closeSurface(s, 'report')
}

/** What is kept in localStorage, if it reads as surfaces; anything else is none open. */
export function readSurfaces(raw: unknown): Surfaces {
  if (typeof raw !== 'object' || raw === null) return NO_SURFACES
  const { active, open } = raw as Partial<Surfaces>
  if (!Array.isArray(open)) return NO_SURFACES
  const valid = [...new Set(open.filter((x): x is Surface => SURFACES.includes(x)))]
  return { active: active && valid.includes(active) ? active : (valid[0] ?? null), open: valid }
}

/** The workspace's open artifacts, newest first. */
export function browserTabs(artifacts: readonly Artifact[] | undefined): Artifact[] {
  return (artifacts ?? []).filter((a) => a.closed !== true).toSorted((a, b) => b.at - a.at)
}

export const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : null)

/**
 * The page open in the workspace that an agent works in: the one at `url`, else its own on the
 * same server (`mine` the last it was on), never a page the user opened there. With no `url`,
 * the last it was on, else the newest local one, whoever opened it.
 */
export function pageFor(
  tabs: readonly Artifact[],
  chatId: string,
  mine: string | undefined,
  url: string | undefined
): string | null {
  const last = tabs.find((a) => a.url === mine)
  if (url === undefined) return (last ?? tabs.find((a) => isLocal(a.url)))?.url ?? null
  const same = (a: Artifact | undefined) => a !== undefined && originOf(a.url) === originOf(url)
  if (tabs.some((a) => a.url === url)) return url
  if (last && same(last)) return last.url
  return tabs.find((a) => chatId !== '' && a.chatId === chatId && same(a))?.url ?? null
}

/** After closing `closedUrl`: the next artifact (older), else the newer one, else none. */
export function afterClose(
  view: PanelView,
  tabs: readonly Artifact[],
  closedUrl: string
): PanelView {
  if (!isBrowser(view) || view.browser !== closedUrl) return view
  const at = tabs.findIndex((a) => a.url === closedUrl)
  const next = tabs[at + 1] ?? tabs[at - 1]
  return next ? { browser: next.url } : 'artifacts'
}

/**
 * What the panel can show of `view`: Checks need a PR, Report a report; Artifacts shows the
 * page last seen (`last`) if it is still there, else the newest, else its empty state.
 */
export function shownView(
  view: PanelView,
  hasPr: boolean,
  tabs: readonly Artifact[],
  last: string | null,
  hasReport = false
): PanelView {
  if (view === 'checks') return hasPr ? 'checks' : 'changes'
  if (view === 'report') return hasReport ? 'report' : 'changes'
  if (view === 'changes') return view
  const has = (url: string | null) => url !== null && tabs.some((a) => a.url === url)
  if (isBrowser(view) && has(view.browser)) return view
  if (last !== null && has(last)) return { browser: last }
  return tabs[0] ? { browser: tabs[0].url } : 'artifacts'
}

/** A page's id for its native webview (`browser-<id>`): FNV-1a 64 of its URL, in hex. */
export function browserId(url: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(url)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return hash.toString(16)
}

/** A live publish of a URL the workspace already had: its page reloads. */
export function republished(artifacts: readonly Artifact[] | undefined, url: string): boolean {
  return (artifacts ?? []).some((a) => a.url === url)
}

/** Tabs titled by Claude, else by their page's current title (kept in memory, by page id). */
export function withPageTitles(
  tabs: readonly Artifact[],
  titles: Readonly<Record<string, string>>
): Artifact[] {
  return tabs.map((a) => (a.title === '' ? { ...a, title: titles[browserId(a.url)] ?? '' } : a))
}

/** The chat keeps at least this much beside a page (its 1px splitter included). */
const CHAT_MIN = 421

/** The widest a page may be: the window, less the sidebar, less the chat's minimum. */
export function pageCap(windowWidth: number, side: number): number {
  return Math.max(0, windowWidth - side - CHAT_MIN)
}

/** The artifacts whose title (or "Artifact" when it has none) or chat contains `query`. */
export function matchArtifacts(
  list: readonly Artifact[],
  query: string,
  chatOf: (a: Artifact) => string
): Artifact[] {
  const q = query.trim().toLowerCase()
  if (q === '') return [...list]
  return list.filter((a) => `${a.title || 'Artifact'} ${chatOf(a)}`.toLowerCase().includes(q))
}

/**
 * What an address bar's text opens: a web address as typed (`https://` added, `http://` for a
 * local server), anything else a web search. Null for nothing typed.
 */
export function addressFor(typed: string): string | null {
  const text = typed.trim()
  if (text === '') return null
  if (/^https?:\/\//i.test(text)) return text
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(text)
  if (local) return `http://${text}`
  const host =
    /^[^\s/]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(text) || /^[^\s/]+:\d+(\/\S*)?$/.test(text)
  if (host) return `https://${text}`
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`
}
