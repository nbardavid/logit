// The phone's app, laid out as the desktop: a workspace's chat fills the screen; the menu from
// the left is the sidebar (every workspace, "Needs you" first, then each project in sidebar
// order with its Parked group folded at its foot); the panel from the right is its Report and
// PR. A swipe opens either side and closes it again; the system's back closes it too.
import { invoke } from '@tauri-apps/api/core'
import { BellIcon, DownloadIcon, MenuIcon, PlusIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Pressable } from '@/components/ui/pressable'
import { Arrive, Fold, Presence, useClosing } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { HostList } from '../app/use-host'
import type { Workspace } from '../model/catalog'
import type { Feed } from './hub'
import type { LinkStatus } from './transport'

import { useNow } from '../app/sidebar'
import { Dot } from '../app/status-dot'
import { useCatalog, withWorkspace } from '../app/use-catalog'
import { needsOf, useNeedsSeen } from '../app/use-needs'
import { useReports } from '../app/use-reports'
import { NewWorkspaceSheet, phoneAsk, WorkspaceSheet } from './actions'
import { type Edge, useDrag } from './drag'
import { FoldList } from './fold-list'
import { promptInstall, useInstallOffer } from './install'
import { Offer, Parked, Row, Section } from './list'
import {
  hostSignals,
  isIos,
  isStandalone,
  keepCatalog,
  keptCatalog,
  listSections,
  pushAllowed,
  showInstall,
  shownName,
} from './model'
import { Drawer, Quiet } from './panels'
import { hasPr } from './pr'
import { notificationState, subscribe } from './push'
import { MacMark, StatusLine, useNetwork } from './status-bar'
import { WorkspaceScreen } from './workspace'

/** `#w=<id>`: the workspace a notification (or the back stack) points at. */
const hashWorkspace = () => {
  const match = /^#w=(.+)$/.exec(location.hash)
  return match ? decodeURIComponent(match[1] ?? '') : null
}

/** The workspace last on screen, kept on this phone. */
const LAST = 'logit.phone.workspace'
function lastWorkspace(): string | null {
  try {
    return localStorage.getItem(LAST)
  } catch {
    return null
  }
}
function keepLast(id: string) {
  try {
    localStorage.setItem(LAST, id)
  } catch {
    // Refused: the next launch opens on the first workspace.
  }
}

type Side = 'left' | 'right'

/** Inside something that scrolls sideways: a swipe there is its own, not the panels'. */
function scrollsSideways(target: EventTarget | null) {
  if (!(target instanceof Element)) return false
  if (target.closest('[data-swipe-own]') !== null) return true
  const wide = target.closest('pre, table, .phone-scroll-x, .overflow-x-auto')
  return wide !== null && wide.scrollWidth > wide.clientWidth
}

/** The Mac says the same list every 2 s: only a new one draws. */
const sameList = (a: HostList | null, b: HostList) => JSON.stringify(a) === JSON.stringify(b)

/** The page is on screen (not in the app switcher, not locked). */
function useVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return visible
}

export function Shell({ feed, status }: { feed: Feed; status: LinkStatus }) {
  const online = status === 'online'
  const network = useNetwork()
  const visible = useVisible()
  const now = useNow()
  // The list as this phone last saw it shows at once; the Mac's own takes its place.
  const [kept] = useState(keptCatalog)
  const { catalog, optimistic, reload, status: loaded } = useCatalog(undefined, kept)
  useEffect(() => {
    if (catalog !== kept) keepCatalog(catalog)
  }, [catalog, kept])
  const [hostList, setHostList] = useState<HostList | null>(null)
  const heard = useCallback(
    (list: HostList) => setHostList((was) => (sameList(was, list) ? was : list)),
    []
  )
  useEffect(() => feed.onHostList(heard), [feed, heard])

  // The workspace on screen: a notification's, else the last one, else the first in the menu.
  const [openId, setOpenId] = useState<string | null>(() => {
    const first = hashWorkspace()
    if (first !== null) history.replaceState(null, '', location.pathname + location.search)
    return first ?? lastWorkspace()
  })
  // The side panel open. On a first launch, the menu: there is nothing on screen to read yet.
  const [side, setSide] = useState<Side | null>(() => (openId === null ? 'left' : null))
  const order = useMemo(
    () =>
      listSections(catalog, {}).groups.flatMap((g) => [...g.rows, ...g.parked].map((r) => r.ws)),
    [catalog]
  )
  const current =
    order.find((w) => w.id === openId)?.id ?? (openId === null ? (order[0]?.id ?? null) : null)
  // The first one stays the one: a row added, parked or deleted on the Mac never swaps the screen.
  if (openId === null && current !== null && loaded.kind !== 'loading') setOpenId(current)
  const shownId = loaded.kind === 'loading' ? (openId ?? current) : current
  const reports = useReports(shownId ?? undefined, side === 'right')

  const refresh = useRef(() => {})
  refresh.current = () => {
    void reload().catch(() => {})
    reports.list.retry()
  }

  // Back from a cut: what the Mac has now first, then the chats read again on it (`epoch`).
  const [epoch, setEpoch] = useState(0)
  const cut = useRef(false)
  useEffect(() => {
    if (!online) return
    const back = cut.current
    cut.current = false
    let live = true
    refresh.current()
    invoke<{ list: HostList }>('host_status')
      .then(
        (s) => live && heard(s.list),
        () => {}
      )
      .finally(() => {
        if (live && back) setEpoch((n) => n + 1)
      })
    return () => {
      live = false
      cut.current = true
    }
  }, [online, heard])

  // The Mac says when the catalog or a page was written. An older one doesn't: its chats'
  // moves tell (a chat started, asked, finished), and now and then while on screen.
  useEffect(() => feed.onChanged(() => refresh.current()), [feed])
  const moves = (hostList?.chats ?? [])
    .map((h) => `${h.id}${Number(h.working)}${Number(h.waiting)}${Number(h.unread)}`)
    .join()
  useEffect(() => {
    if (moves !== '') refresh.current()
  }, [moves])
  useEffect(() => {
    if (!online || !visible) return
    const timer = setInterval(() => refresh.current(), 30_000)
    return () => clearInterval(timer)
  }, [online, visible])

  // The page on screen was written again: read whole (the list has it without its images).
  const listedAt = reports.list.reports?.find((r) => r.workspaceId === shownId)?.at ?? 0
  const readAt = reports.entry?.report?.at ?? 0
  const behind = reports.entry?.loading === false && listedAt > readAt
  const readPage = useRef(reports.retry)
  readPage.current = reports.retry
  useEffect(() => {
    if (behind) readPage.current()
  }, [behind, listedAt])

  // The page back on screen, or the network back: dial now, not after the backoff.
  useEffect(() => {
    if (visible) feed.wake()
  }, [visible, feed])
  useEffect(() => {
    const wake = () => feed.wake()
    window.addEventListener('online', wake)
    return () => window.removeEventListener('online', wake)
  }, [feed])

  // The Mac knows which workspace the phone looks at: no push for what is on screen.
  useEffect(() => {
    if (online) feed.tell({ viewing: visible ? shownId : null })
  }, [online, visible, shownId, feed])

  // The phone's actions: the composer, a workspace's menu, and where to land after them.
  const [composing, setComposing] = useState(false)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [startOn, setStartOn] = useState<string | null>(null)
  const [landOn, setLandOn] = useState<string | null>(null)
  const [actionFailed, setActionFailed] = useState<string | null>(null)
  const sheetOpen = composing || menuFor !== null
  // A refusal says itself for a few seconds (or until tapped).
  useEffect(() => {
    if (actionFailed === null) return
    const timer = setTimeout(() => setActionFailed(null), 4000)
    return () => clearTimeout(timer)
  }, [actionFailed])

  const closeSide = () => setSide(null)
  const open = (id: string) => {
    keepLast(id)
    setStartOn(null)
    setOpenId(id)
    closeSide()
  }
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const onMessage = (e: MessageEvent<{ workspace?: string }>) => {
      if (typeof e.data?.workspace === 'string') openRef.current(e.data.workspace)
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [])

  // The side panels follow the finger: right brings the menu (or puts the right panel away),
  // left the reverse.
  const leftPanel = useRef<HTMLElement>(null)
  const rightPanel = useRef<HTMLElement>(null)
  const drag = useDrag({
    pick: (dx, dy, target) => {
      if (sheetOpen || Math.abs(dx) < Math.abs(dy) * 1.2 || scrollsSideways(target)) return null
      const wants = dx > 0 ? 'left' : 'right'
      const edge = side ?? wants
      // An open panel only goes back where it came from.
      if (side !== null && wants === side) return null
      const panel = edge === 'left' ? leftPanel.current : rightPanel.current
      return panel === null ? null : { edge, open: side !== null, panel }
    },
    settle: (edge: Edge, on) => {
      if (!on) closeSide()
      else if (edge !== 'bottom') setSide(edge)
    },
  })

  // Notifications: asked once, from the header; on iOS only in the installed app (Safari
  // tabs cannot push), anywhere on Android.
  const [permission, setPermission] = useState(notificationState)
  useEffect(() => {
    if (online && permission === 'granted') void subscribe(feed).catch(() => {})
  }, [online, permission, feed])
  const askNotifications = async () => {
    const answer = await Notification.requestPermission()
    setPermission(answer)
  }
  const standalone = isStandalone()
  const canAsk =
    permission === 'default' &&
    pushAllowed(isIos(navigator.userAgent, navigator.maxTouchPoints), standalone)
  const installable = showInstall(useInstallOffer(), standalone)

  // Who needs you, as the sidebar decides it, from the host's list (the list opens no chat).
  const [seen, setSeen] = useNeedsSeen()
  const signals = useMemo(() => hostSignals(catalog, hostList?.chats ?? []), [catalog, hostList])
  const needs = needsOf({
    catalog,
    chats: [],
    here: shownId,
    mergedOf: () => false,
    order,
    reports,
    seen,
    setSeen,
    signals,
  })
  const sections = listSections(catalog, needs.unread)
  const projectOf = (ws: Workspace) => catalog.projects.find((p) => p.id === ws.projectId)
  const away = statusStale(status, network)

  const shownWs = catalog.workspaces.find((w) => w.id === shownId)
  const shownProject = shownWs && projectOf(shownWs)

  // A workspace made from the phone opens once the list has it.
  useEffect(() => {
    if (landOn === null) return
    const made = catalog.workspaces.find((w) => w.path === landOn)
    if (made === undefined) return
    setLandOn(null)
    open(made.id)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- open is this render's
  }, [catalog, landOn])

  /** A chat made (or asked) on the Mac comes on screen here. */
  const showChat = (chatId: string | undefined) => {
    if (chatId !== undefined) setStartOn(chatId)
    void reload().catch(() => {})
  }
  const quickAsk = (ask: Parameters<typeof phoneAsk>[0]) => {
    setActionFailed(null)
    phoneAsk<{ chatId?: string }>(ask).then(
      (a) => {
        closeSide()
        showChat(a.chatId)
      },
      (error: unknown) => setActionFailed(error instanceof Error ? error.message : String(error))
    )
  }
  /** A name or a park: shown at once, then done on the Mac; a refusal puts it back. */
  const change = (id: string, to: { name: string } | { paused: boolean }) => {
    setMenuFor(null)
    setActionFailed(null)
    optimistic(
      withWorkspace(id, (w) => ({ ...w, ...to })),
      async () =>
        phoneAsk(
          'name' in to
            ? { name: to.name, op: 'workspace_rename', workspaceId: id }
            : { op: 'workspace_pause', paused: to.paused, workspaceId: id }
        )
    ).then(
      () => refresh.current(),
      (error: unknown) => setActionFailed(error instanceof Error ? error.message : String(error))
    )
  }
  const menuWs = catalog.workspaces.find((w) => w.id === menuFor) ?? null

  const row = (ws: Workspace, depth: number, withProject = false) => (
    <Row
      key={ws.id}
      ws={ws}
      depth={depth}
      catalog={catalog}
      project={withProject ? projectOf(ws) : undefined}
      signal={signals[ws.id] ?? null}
      stop={needs.stops[ws.id] ?? null}
      asks={needs.unread[ws.id] === true}
      now={now}
      disabled={away}
      onOpen={() => open(ws.id)}
      onMenu={() => setMenuFor(ws.id)}
    />
  )

  // No workspace on screen: its list is on the way, or it was deleted on the Mac meanwhile.
  let elsewhere = <Dot tone="working" label="Loading" />
  if (loaded.kind !== 'loading')
    elsewhere = (
      <span className="flex flex-col items-center gap-3">
        {openId === null ? 'No workspace yet.' : 'This workspace is gone.'}
        <Button
          variant="outline"
          size="touch-field"
          onClick={() => (openId === null ? setComposing(true) : setSide('left'))}
        >
          {openId === null ? 'New workspace' : 'See the others'}
        </Button>
      </span>
    )

  const banner = <StatusLine status={status} now={now} network={network} />
  return (
    <div className="bg-background relative h-full touch-pan-y overflow-hidden" {...drag}>
      {/* Under a side panel, the screen is out of reach (taps, focus, the screen reader). */}
      <Arrive on={shownId} className="h-full">
        {shownWs !== undefined && shownProject !== undefined ? (
          <WorkspaceScreen
            key={shownWs.id}
            epoch={epoch}
            away={away}
            ws={shownWs}
            project={shownProject}
            catalog={catalog}
            hostList={hostList}
            reports={reports}
            online={online}
            banner={banner}
            onMenu={() => setSide('left')}
            side={side === 'right'}
            sidePanel={rightPanel}
            onSide={(on) => setSide(on ? 'right' : null)}
            startOn={startOn}
            onActions={() => setMenuFor(shownWs.id)}
            onNewChat={() => quickAsk({ op: 'chat_new', workspaceId: shownWs.id })}
            onAskPr={() => quickAsk({ op: 'ask_for_pr', workspaceId: shownWs.id })}
          />
        ) : (
          <div className="flex h-full flex-col">
            <header className="pt-safe border-b">
              <div className="flex h-12 items-center gap-1 px-1">
                <IconButton
                  label="Menu"
                  size="icon-touch"
                  variant="touch"
                  tip={false}
                  onClick={() => setSide('left')}
                >
                  <MenuIcon />
                </IconButton>
                <span className="text-foreground flex-1 text-touch-lg font-semibold">logit</span>
              </div>
            </header>
            {banner}
            <Quiet>{elsewhere}</Quiet>
          </div>
        )}
      </Arrive>
      <Drawer
        side="left"
        panel={leftPanel}
        open={side === 'left'}
        label="Workspaces"
        onClose={closeSide}
      >
        <header className="pt-safe flex-none">
          <div className="flex h-13 items-center gap-3 px-4">
            <h1 className="text-foreground flex-1 text-touch-title font-semibold">logit</h1>
            <MacMark status={status} />
            <span className="-mr-2">
              <IconButton
                label="New workspace"
                size="icon-touch"
                variant="touch"
                tip={false}
                disabled={away}
                onClick={() => setComposing(true)}
              >
                <PlusIcon />
              </IconButton>
            </span>
          </div>
          <StatusLine status={status} now={now} network={network} />
          {(installable || canAsk) && (
            <div className="flex flex-col gap-2 px-4 pt-1 pb-3">
              {installable && (
                <Offer
                  icon={<DownloadIcon className="size-4" />}
                  label="Install logit"
                  hint="On your home screen"
                  onClick={() => void promptInstall().catch(() => {})}
                />
              )}
              {canAsk && (
                <Offer
                  icon={<BellIcon className="size-4" />}
                  label="Turn on notifications"
                  hint="When needed"
                  onClick={() => void askNotifications()}
                />
              )}
            </div>
          )}
        </header>
        <main
          className={cn(
            'phone-scroll pb-safe min-h-0 flex-1 transition-opacity duration-200',
            away && 'opacity-55'
          )}
          aria-disabled={away || undefined}
        >
          {loaded.kind === 'loading' && catalog.projects.length === 0 ? (
            <div className="grid place-items-center pt-24" aria-label="Loading">
              <Dot tone="working" />
            </div>
          ) : (
            <>
              <Fold>
                {sections.needs.length > 0 && (
                  <Section label={`Needs you · ${sections.needs.length}`} warn>
                    <FoldList
                      rows={sections.needs.map((ws) => ({ id: ws.id, node: row(ws, 0, true) }))}
                    />
                  </Section>
                )}
              </Fold>
              {sections.groups.map((g) =>
                g.rows.length + g.parked.length === 0 ? null : (
                  <Section key={g.project.id} label={g.project.name} project={g.project}>
                    <FoldList
                      rows={g.rows.map((r) => ({ id: r.ws.id, node: row(r.ws, r.depth) }))}
                    />
                    <Fold>
                      {g.parked.length > 0 && (
                        <Parked count={g.parked.length}>
                          <FoldList
                            rows={g.parked.map((r) => ({ id: r.ws.id, node: row(r.ws, r.depth) }))}
                          />
                        </Parked>
                      )}
                    </Fold>
                  </Section>
                )
              )}
              {catalog.workspaces.length === 0 && loaded.kind !== 'loading' && (
                <p className="text-muted-foreground px-8 pt-24 text-center text-touch">
                  No workspaces yet. Start one with +.
                </p>
              )}
            </>
          )}
        </main>
      </Drawer>
      <Presence>
        {actionFailed !== null && (
          <Toast text={actionFailed} onClose={() => setActionFailed(null)} />
        )}
      </Presence>
      <NewWorkspaceSheet
        open={composing}
        online={online}
        projects={catalog.projects}
        projectId={shownWs?.projectId}
        onClose={() => setComposing(false)}
        onCreated={(path) => {
          setComposing(false)
          setLandOn(path)
          void reload().catch(() => {})
        }}
      />
      <WorkspaceSheet
        ws={menuWs}
        online={online}
        title={menuWs === null ? '' : shownName(menuWs, catalog.chats)}
        hasPr={menuWs !== null && hasPr(menuWs.path)}
        onChange={change}
        onClose={() => setMenuFor(null)}
        onDone={(done) => {
          const id = menuFor
          setMenuFor(null)
          if (done.removed === true && id === shownId) setOpenId(null)
          else if (done.chatId !== undefined && id !== null) {
            if (id !== shownId) open(id)
            else closeSide()
          }
          showChat(done.chatId)
        }}
      />
    </div>
  )
}

/** A refusal, over the screen for a few seconds or until tapped. */
function Toast({ onClose, text }: { text: string; onClose: () => void }) {
  const closing = useClosing()
  return (
    <Pressable
      role="alert"
      className={cn(
        'bg-foreground text-background animate-in fade-in slide-in-from-bottom-1 absolute inset-x-4 bottom-24 z-60 rounded-xl px-4 py-3 text-touch shadow-popover transition-opacity duration-160',
        closing && 'opacity-0'
      )}
      onClick={onClose}
    >
      {text}
    </Pressable>
  )
}

/** The list is the last one known, read only, while the Mac can't be reached. */
const statusStale = (status: LinkStatus, network: boolean) =>
  !network || (typeof status === 'object' && 'offline' in status)
