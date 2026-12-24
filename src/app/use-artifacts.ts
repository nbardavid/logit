// The right panel's surfaces per workspace (kept in localStorage), the page its Browser
// shows. What the user opens and closes there; what comes by itself is beside.ts's.
import { useCallback, useEffect, useRef, useState } from 'react'

import type { Published } from '../chat/model'

import { type Artifact, type Catalog, isNew } from '../model/catalog'
import {
  afterClose,
  browserTabs,
  closeSurface,
  isBrowser,
  NO_SURFACES,
  openSurface,
  type PanelView,
  readSurfaces,
  republished,
  shownSurfaces,
  shownView,
  type Surface,
  surfaceOf,
  type Surfaces,
} from './browser-tabs'
import { reloadPage } from './use-browser'

interface Options {
  catalog: Catalog
  /** The workspace on screen. */
  workspaceId: string | undefined
  /** The workspace has a report (or a failed read of one) to show. */
  hasReport: boolean
  addArtifact: (
    wsId: string,
    url: string,
    title: string,
    chatId: string,
    live: boolean
  ) => Promise<void>
  closeArtifact: (wsId: string, url: string) => Promise<void>
  seeArtifact: (wsId: string, url: string) => Promise<void>
  /** The user opened a page in a workspace: its panel is theirs. */
  onOpened: (wsId: string) => void
  /** A page closed for good: its native webview can go. */
  onClosed: (url: string) => void
}

/** `VITE_FAKE_ARTIFACTS=10 bun run dev`: that many fake artifacts on every workspace. */
const FAKES = import.meta.env.DEV ? Number(import.meta.env.VITE_FAKE_ARTIFACTS ?? 0) : 0

/** Dev only: fake artifacts, closed and seen in memory, never saved. */
function useFakes() {
  const [fakes, setFakes] = useState<Artifact[]>([])
  useEffect(() => {
    if (FAKES > 0)
      void import('../dev/fake-artifacts').then((m) => setFakes(m.fakeArtifacts(FAKES, Date.now())))
  }, [])
  const isFake = useCallback((url: string) => fakes.some((a) => a.url === url), [fakes])
  const edit = useCallback(
    (url: string, patch: Partial<Artifact>) =>
      setFakes((list) => list.map((a) => (a.url === url ? { ...a, ...patch } : a))),
    []
  )
  return { edit, fakes, isFake }
}

const SURFACES_KEY = 'logit.surfaces'

/** Every workspace's surfaces as this window last left them. */
function loadSurfaces(): Record<string, Surfaces> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SURFACES_KEY) ?? '{}')
    if (typeof raw !== 'object' || raw === null) return {}
    return Object.fromEntries(Object.entries(raw).map(([id, s]) => [id, readSurfaces(s)]))
  } catch {
    return {}
  }
}

/** A workspace never opened yet: its task page if it has one, else nothing (the list). */
const firstSurfaces = (hasReport: boolean): Surfaces =>
  hasReport ? { active: 'report', open: ['report'] } : NO_SURFACES

export function useArtifacts(o: Options) {
  const [all, setAll] = useState(loadSurfaces)
  useEffect(() => {
    try {
      localStorage.setItem(SURFACES_KEY, JSON.stringify(all))
    } catch {
      // Storage full or refused: the surfaces only last the session.
    }
  }, [all])
  /** The page last on screen, per workspace: the Browser opens it again. */
  const [lasts, setLasts] = useState<Record<string, string>>({})
  const fake = useFakes()
  const ws = o.catalog.workspaces.find((w) => w.id === o.workspaceId)
  const tabs = browserTabs([...(ws?.artifacts ?? []), ...fake.fakes])
  const id = o.workspaceId
  const { hasReport } = o
  const surfaces = shownSurfaces(
    (id === undefined ? undefined : all[id]) ?? firstSurfaces(hasReport),
    hasReport
  )
  const last = id === undefined ? null : (lasts[id] ?? null)
  const VIEW = { git: 'changes', pr: 'checks', report: 'report' } as const
  let view: PanelView | null = null
  if (surfaces.active === 'browser') view = shownView('artifacts', false, tabs, last)
  else if (surfaces.active !== null) view = VIEW[surfaces.active]

  const edit = useCallback(
    (wsId: string, change: (s: Surfaces) => Surfaces) =>
      setAll((a) => {
        const next = change(a[wsId] ?? firstSurfaces(wsId === id && hasReport))
        return a[wsId] === next ? a : { ...a, [wsId]: next }
      }),
    [id, hasReport]
  )

  /** Shows `next`, opening its surface if it was not. */
  const setView = useCallback(
    (next: PanelView) => {
      if (id === undefined) return
      if (isBrowser(next)) setLasts((s) => ({ ...s, [id]: next.browser }))
      edit(id, (s) => openSurface(s, surfaceOf(next)))
    },
    [id, edit]
  )
  const open = useCallback(
    (surface: Surface) => {
      if (id !== undefined) edit(id, (s) => openSurface(s, surface))
    },
    [id, edit]
  )
  const closeTab = useCallback(
    (surface: Surface) => {
      if (id !== undefined) edit(id, (s) => closeSurface(s, surface))
    },
    [id, edit]
  )
  // A page on screen is read (its "new" dot goes), and is the one Artifacts opens next time.
  const [watched, setWatched] = useState<string | null>(null)
  const onScreen = tabs.find((a) => a.url === watched)
  const unseen = onScreen !== undefined && isNew(onScreen)
  const { seeArtifact } = o
  const { edit: editFake, isFake } = fake
  useEffect(() => {
    if (watched === null || id === undefined) return
    setLasts((s) => (s[id] === watched ? s : { ...s, [id]: watched }))
    if (!unseen || onScreen === undefined) return
    if (isFake(onScreen.url)) editFake(onScreen.url, { seenAt: Date.now() })
    else void seeArtifact(id, onScreen.url).catch(() => {})
  }, [unseen, id, watched, onScreen, seeArtifact, isFake, editFake])

  const latest = useRef(o)
  latest.current = o

  /** The user opens a page: forward in its workspace's Browser, on screen or not. */
  const showPage = useCallback((wsId: string, url: string) => {
    latest.current.onOpened(wsId)
    setLasts((s) => ({ ...s, [wsId]: url }))
    // Not on screen, whether it has a report is not known: its tab only draws if it does.
    const first = firstSurfaces(latest.current.workspaceId !== wsId || latest.current.hasReport)
    setAll((a) => ({ ...a, [wsId]: openSurface(a[wsId] ?? first, 'browser') }))
  }, [])

  /** A chat published `artifact`: listed; what shows it is the rule's (beside.ts). */
  const published = useCallback(
    (wsId: string, chatId: string, artifact: Published, live: boolean) => {
      const { addArtifact, catalog } = latest.current
      const known = catalog.workspaces.find((w) => w.id === wsId)?.artifacts
      // A new version of a page already open: it reloads.
      if (live && republished(known, artifact.url)) reloadPage(artifact.url)
      // Found again in a transcript, as it is listed: nothing to write, nothing to draw again.
      const listed =
        known?.some((a) => a.url === artifact.url && a.title === artifact.title) === true
      if (!live && listed) return
      void addArtifact(wsId, artifact.url, artifact.title, chatId, live).catch(() => {})
    },
    []
  )

  const close = (url: string) => {
    if (id === undefined) return
    const next = afterClose(view ?? 'artifacts', tabs, url)
    if (isBrowser(next)) setLasts((s) => ({ ...s, [id]: next.browser }))
    if (isFake(url)) editFake(url, { closed: true })
    else void o.closeArtifact(id, url).catch(() => {})
    o.onClosed(url)
  }

  /** An address typed in the Browser with no page: a page of its own, on screen. */
  const visit = (url: string) => {
    if (id === undefined) return
    void o
      .addArtifact(id, url, '', '', true)
      .then(() => showPage(id, url))
      .catch(() => {})
  }

  /** The chat an artifact came from, by its title ('' when unknown). */
  const chatOf = (a: Artifact) => o.catalog.chats.find((c) => c.id === a.chatId)?.title ?? ''

  return {
    chatOf,
    close,
    closeTab,
    /** The page last on screen there. */
    last,
    open,
    published,
    setView,
    showPage,
    surfaces,
    tabs,
    view,
    visit,
    /** The page on screen right now, or null. */
    watch: (url: string | null) => {
      // Same component, so React allows it mid-render: it renders again before committing.
      if (url !== watched) setWatched(url)
    },
  }
}
