// The phone's app, laid out as the desktop: a workspace's chat fills the screen; the menu from
// the left is the sidebar (every workspace, "Needs you" first, then each project in sidebar
// order with its Parked group folded at its foot); the panel from the right is its Report and
// PR. A swipe opens either side and closes it again; the system's back closes it too.
import { invoke } from '@tauri-apps/api/core'
import { BellIcon, ChevronRightIcon, DownloadIcon, MenuIcon, PlusIcon } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { cn } from '@/lib/utils'

import type { HostList } from '../app/use-host'
import type { Catalog, Project, Signal, Workspace } from '../model/catalog'
import type { Feed } from './hub'
import type { LinkStatus } from './transport'

import { rowTone, type Stop, STOP_WORD } from '../app/needs'
import {
  ageLabel,
  colourWord,
  metaStop,
  ProjectAvatar,
  useNow,
  workspaceFacts,
} from '../app/sidebar'
import { Dot, type Tone } from '../app/status-dot'
import { useCatalog } from '../app/use-catalog'
import { needsOf, useNeedsSeen } from '../app/use-needs'
import { useReports } from '../app/use-reports'
import { NewWorkspaceSheet, phoneAsk, WorkspaceSheet } from './actions'
import { promptInstall, useInstallOffer } from './install'
import { hostSignals, isIos, isStandalone, listSections, pushAllowed, showInstall } from './model'
import { fromB64 } from './pairing'
import { MacMark, StatusLine, useNetwork } from './status-bar'
import { Drawer, IconButton, WorkspaceScreen } from './workspace'

const NO_LIST: HostList = { chats: [], terms: [] }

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
const scrollsSideways = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest('pre, table, .phone-scroll-x, [data-swipe-own]') !== null

/** A sideways swipe: right or left, or null when it was a tap or a scroll. */
export function swipeOf(dx: number, dy: number): 'right' | 'left' | null {
  if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.6) return null
  return dx > 0 ? 'right' : 'left'
}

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

/** This phone's push subscription, made with the Mac's key and handed to the Mac. */
async function subscribe(feed: Feed) {
  const registration = await navigator.serviceWorker.ready
  const key = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      off()
      reject(new Error('the Mac sent no key'))
    }, 10_000)
    const off = feed.onVapid((k) => {
      clearTimeout(timer)
      off()
      resolve(k)
    })
    feed.tell({ vapid: true })
  })
  const wanted = fromB64(key)
  let sub = await registration.pushManager.getSubscription()
  const had = sub?.options.applicationServerKey
  const same =
    had != null &&
    new Uint8Array(had).length === wanted.length &&
    new Uint8Array(had).every((b, i) => b === wanted[i])
  // Made with another key (the Mac's changed): it would never deliver.
  if (sub !== null && !same) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await registration.pushManager.subscribe({
    applicationServerKey: wanted,
    userVisibleOnly: true,
  })
  feed.tell({ push: sub.toJSON() })
}

type Permission = NotificationPermission | 'unsupported'

const notificationState = (): Permission =>
  typeof Notification === 'undefined' ||
  !('serviceWorker' in navigator) ||
  !('PushManager' in window)
    ? 'unsupported'
    : Notification.permission

export function Shell({ feed, status }: { feed: Feed; status: LinkStatus }) {
  const online = status === 'online'
  const network = useNetwork()
  const visible = useVisible()
  const now = useNow()
  const { catalog, reload, status: loaded } = useCatalog()
  const [hostList, setHostList] = useState<HostList>(NO_LIST)
  useEffect(() => feed.onHostList(setHostList), [feed])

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
  const shownId = loaded.kind === 'loading' ? openId : current
  const reports = useReports(shownId ?? undefined)

  // Back from a reconnect: the screens open their chats again on fresh transcripts (the key).
  const [epoch, setEpoch] = useState(0)
  const was = useRef<'never' | 'on' | 'away'>('never')
  const retryList = useRef(reports.list.retry)
  retryList.current = reports.list.retry
  useEffect(() => {
    if (!online) {
      if (was.current === 'on') was.current = 'away'
      return
    }
    if (was.current === 'away') {
      setEpoch((n) => n + 1)
      void reload().catch(() => {})
      retryList.current()
    }
    was.current = 'on'
    invoke<{ list: HostList }>('host_status').then(
      (s) => setHostList(s.list),
      () => {}
    )
  }, [online, reload])

  // The host's list moved (a chat started, stopped, asked, finished): names, pages and stops
  // may have too. And now and then while on screen, for what the list doesn't say.
  const moves = hostList.chats
    .map((h) => `${h.id}${Number(h.working)}${Number(h.waiting)}${Number(h.unread)}`)
    .join()
  useEffect(() => {
    if (!online) return
    void reload().catch(() => {})
    retryList.current()
  }, [moves, online, reload])
  useEffect(() => {
    if (!online || !visible) return
    const timer = setInterval(() => {
      void reload().catch(() => {})
      retryList.current()
    }, 30_000)
    return () => clearInterval(timer)
  }, [online, visible, reload])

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

  // A side panel open is one step in the history, so the system's back closes it.
  const pushed = useRef(false)
  const openSide = (next: Side) => {
    if (!pushed.current) {
      history.pushState(null, '', location.pathname + location.search)
      pushed.current = true
    }
    setSide(next)
  }
  const closeSide = () => {
    if (pushed.current) history.back()
    else setSide(null)
  }
  const open = (id: string) => {
    keepLast(id)
    setStartOn(null)
    setOpenId(id)
    closeSide()
  }
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const onPop = () => {
      pushed.current = false
      setSide(null)
    }
    const onMessage = (e: MessageEvent<{ workspace?: string }>) => {
      if (typeof e.data?.workspace === 'string') openRef.current(e.data.workspace)
    }
    window.addEventListener('popstate', onPop)
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('popstate', onPop)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
  }, [])

  // A swipe right brings the menu (or puts the right panel away), a swipe left the reverse.
  const touch = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touch.current =
      e.touches.length === 1 && t !== undefined && !sheetOpen && !scrollsSideways(e.target)
        ? { x: t.clientX, y: t.clientY }
        : null
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const from = touch.current
    const t = e.changedTouches[0]
    touch.current = null
    if (from === null || t === undefined) return
    const swipe = swipeOf(t.clientX - from.x, t.clientY - from.y)
    if (swipe === 'right') {
      if (side === 'right') closeSide()
      else if (side === null) openSide('left')
    } else if (swipe === 'left') {
      if (side === 'left') closeSide()
      else if (side === null && shownWs !== undefined) openSide('right')
    }
  }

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
  const signals = useMemo(() => hostSignals(catalog, hostList.chats), [catalog, hostList])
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
  const line = statusStale(status, network)

  const shownWs = catalog.workspaces.find((w) => w.id === shownId)
  const shownProject = shownWs && projectOf(shownWs)
  const chatIds = catalog.chats
    .filter((c) => c.workspaceId === shownId)
    .map((c) => c.id)
    .join()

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
      disabled={line}
      onOpen={() => open(ws.id)}
      onMenu={() => setMenuFor(ws.id)}
    />
  )

  const banner = <StatusLine status={status} now={now} network={network} />
  return (
    <div
      className="bg-background relative h-full overflow-hidden"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* Under a side panel, the screen is out of reach (taps, focus, the screen reader). */}
      <div className="h-full" inert={side === 'left'}>
        {shownWs !== undefined && shownProject !== undefined ? (
          <WorkspaceScreen
            key={`${shownWs.id}:${epoch}:${chatIds}`}
            ws={shownWs}
            project={shownProject}
            catalog={catalog}
            hostList={hostList}
            reports={reports}
            online={online}
            banner={banner}
            onMenu={() => openSide('left')}
            side={side === 'right'}
            onSide={(on) => (on ? openSide('right') : closeSide())}
            startOn={startOn}
            onActions={() => setMenuFor(shownWs.id)}
            onNewChat={() => quickAsk({ op: 'chat_new', workspaceId: shownWs.id })}
            onAskPr={() => quickAsk({ op: 'ask_for_pr', workspaceId: shownWs.id })}
          />
        ) : (
          <div className="flex h-full flex-col">
            <header className="pt-safe border-b">
              <div className="flex h-12 items-center gap-1 px-1">
                <IconButton label="Menu" onClick={() => openSide('left')}>
                  <MenuIcon className="size-[22px]" strokeWidth={1.75} />
                </IconButton>
                <span className="text-foreground flex-1 text-[16px] font-semibold">logit</span>
              </div>
            </header>
            {banner}
            <div className="text-muted-foreground grid flex-1 place-items-center px-8 pb-24 text-center text-[15px]">
              {loaded.kind === 'loading' ? <Dot tone="working" /> : 'Pick a workspace in the menu.'}
            </div>
          </div>
        )}
      </div>
      <Drawer side="left" open={side === 'left'} label="Workspaces" onClose={closeSide}>
        <header className="pt-safe flex-none">
          <div className="flex h-13 items-center gap-3 px-4">
            <h1 className="text-foreground flex-1 text-[22px] leading-7 font-bold tracking-[-0.01em]">
              logit
            </h1>
            <MacMark status={status} />
            <span className="-mr-2">
              <IconButton label="New workspace" onClick={() => setComposing(true)}>
                <PlusIcon className="size-[22px]" strokeWidth={1.75} />
              </IconButton>
            </span>
          </div>
          <StatusLine status={status} now={now} network={network} />
          {(installable || canAsk) && (
            <div className="flex flex-col gap-2 px-4 pt-1 pb-3">
              {installable && (
                <Offer
                  icon={<DownloadIcon className="size-4" strokeWidth={2} />}
                  label="Install logit"
                  hint="On your home screen"
                  onClick={() => void promptInstall().catch(() => {})}
                />
              )}
              {canAsk && (
                <Offer
                  icon={<BellIcon className="size-4" strokeWidth={2} />}
                  label="Turn on notifications"
                  hint="When an agent needs you"
                  onClick={() => void askNotifications()}
                />
              )}
            </div>
          )}
        </header>
        <main
          className={cn(
            'phone-scroll pb-safe min-h-0 flex-1 transition-opacity duration-200',
            line && 'opacity-55'
          )}
          aria-disabled={line || undefined}
        >
          {loaded.kind === 'loading' && catalog.projects.length === 0 ? (
            <div className="grid place-items-center pt-24" aria-label="Loading">
              <Dot tone="working" />
            </div>
          ) : (
            <>
              {sections.needs.length > 0 && (
                <Section label={`Needs you · ${sections.needs.length}`} warn>
                  {sections.needs.map((ws) => row(ws, 0, true))}
                </Section>
              )}
              {sections.groups.map((g) =>
                g.rows.length + g.parked.length === 0 ? null : (
                  <Section key={g.project.id} label={g.project.name} project={g.project}>
                    {g.rows.map((r) => row(r.ws, r.depth))}
                    {g.parked.length > 0 && (
                      <Parked count={g.parked.length}>
                        {g.parked.map((r) => row(r.ws, r.depth))}
                      </Parked>
                    )}
                  </Section>
                )
              )}
              {catalog.workspaces.length === 0 && loaded.kind !== 'loading' && (
                <p className="text-muted-foreground px-8 pt-24 text-center text-[15px]">
                  No workspaces yet. Start one with +.
                </p>
              )}
            </>
          )}
        </main>
      </Drawer>
      {actionFailed !== null && (
        <button
          type="button"
          className="bg-foreground text-background animate-in fade-in absolute inset-x-4 bottom-24 z-40 rounded-xl px-4 py-3 text-left text-[15px] shadow-lg duration-160"
          onClick={() => setActionFailed(null)}
        >
          {actionFailed}
        </button>
      )}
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
        hasPr={false}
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

/** Held for half a second: `run`, and the click that follows is not a tap. */
function useLongPress(run: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  return {
    cancel,
    fired: () => {
      const was = fired.current
      fired.current = false
      return was
    },
    start: () => {
      fired.current = false
      cancel()
      timer.current = setTimeout(() => {
        fired.current = true
        navigator.vibrate?.(10)
        run()
      }, 480)
    },
  }
}

/** The list is the last one known, read only, while the Mac can't be reached. */
const statusStale = (status: LinkStatus, network: boolean) =>
  !network || (typeof status === 'object' && 'offline' in status)

function Section({
  children,
  label,
  project,
  warn = false,
}: {
  label: string
  project?: Project
  warn?: boolean
  children: ReactNode
}) {
  return (
    <section className="pb-2">
      <h2
        className={cn(
          'flex h-10 items-end gap-2 px-4 pb-2 text-[13px] font-semibold',
          warn ? 'text-warn-ink' : 'text-faint'
        )}
      >
        {project !== undefined && <ProjectAvatar name={project.name} size="sm" />}
        <span className="truncate">{label}</span>
      </h2>
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

/** Parked workspaces: folded under their count, opened in place. */
function Parked({ children, count }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className="text-muted-foreground active:bg-active flex h-11 w-full items-center gap-2.5 px-4 text-[15px] transition-colors duration-120"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="grid size-3.5 place-items-center">
          <ChevronRightIcon
            className={cn('size-4 transition-transform duration-180', open && 'rotate-90')}
          />
        </span>
        Parked
        <span className="text-label tabular-nums">{count}</span>
      </button>
      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-180 ease-in-out motion-reduce:transition-[opacity]',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </div>
  )
}

const TONE_LABEL: Record<Tone, string> = {
  done: 'Done',
  failing: 'Blocked',
  idle: 'Idle',
  waiting: 'Waiting for you',
  working: 'Working',
}

const TINT: Partial<Record<Tone, string>> = {
  done: '[--tone:var(--good)]',
  failing: '[--tone:var(--critical)]',
  waiting: '[--tone:var(--warn)]',
}

const STOP_INK: Record<Stop, string> = {
  blocked: 'text-critical-ink',
  question: 'text-warn-ink',
  ready: 'text-good-ink',
  review: 'text-warn-ink',
}

/** Each level of a sub-workspace steps in this much. */
const STEP = 16

/**
 * A workspace, 44px: what its agent does (the loader, the waiting dot, the done dot while
 * unread), its task, bold while it asks; at the right its stop word, colour word and age.
 * While it asks something unseen, a wash of its tone from the left edge.
 */
function Row({
  asks,
  catalog,
  depth,
  disabled,
  now,
  onMenu,
  onOpen,
  project,
  signal,
  stop: pageStop,
  ws,
}: {
  ws: Workspace
  depth: number
  catalog: Catalog
  /** Shown in "Needs you", where rows of every project meet. */
  project?: Project
  signal: Signal | null
  stop: Stop | null
  asks: boolean
  now: number
  disabled: boolean
  onOpen: () => void
  /** A long press: its menu, as the Mac's right-click. */
  onMenu: () => void
}) {
  const press = useLongPress(onMenu)
  const paused = ws.paused === true
  const stop = paused ? null : pageStop
  // Parked, only the working loader shows.
  const parkedTone = signal === 'working' ? 'working' : null
  const tone = paused ? parkedTone : rowTone(signal, stop)
  const facts = workspaceFacts(ws, catalog.chats)
  const word = colourWord(ws.path)
  const title = ws.name === word ? (facts.task ?? ws.name) : ws.name
  const shownStop = metaStop(stop, asks)
  const bold = !paused && (asks || signal === 'done')
  const tint = asks && tone !== null ? TINT[tone] : undefined
  return (
    <button
      type="button"
      disabled={disabled}
      data-workspace={ws.id}
      className="active:bg-active relative isolate flex h-11 w-full items-center gap-2.5 pr-4 text-left transition-colors duration-120"
      style={{ paddingLeft: 16 + depth * STEP }}
      onClick={() => {
        if (!press.fired()) onOpen()
      }}
      onContextMenu={(e) => e.preventDefault()}
      onTouchStart={press.start}
      onTouchMove={press.cancel}
      onTouchEnd={press.cancel}
    >
      {tint !== undefined && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(90deg,color-mix(in_srgb,var(--tone)_24%,transparent),transparent_72%)]',
            tint
          )}
        />
      )}
      {depth > 0 && (
        // The hairline elbow from the workspace that started it.
        <span
          aria-hidden="true"
          className="border-line-strong pointer-events-none absolute top-0 h-1/2 w-2 rounded-bl-[4px] border-b border-l"
          style={{ left: 16 + (depth - 1) * STEP + 6 }}
        />
      )}
      <span className="grid size-3.5 flex-none place-items-center">
        {tone !== null && <Dot tone={tone} label={TONE_LABEL[tone]} />}
      </span>
      {project !== undefined && <ProjectAvatar name={project.name} size="sm" />}
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-[16px] leading-5',
          bold ? 'text-foreground font-semibold' : 'text-ink-soft',
          paused && 'opacity-60'
        )}
      >
        {title}
      </span>
      <span
        className={cn(
          'text-label flex max-w-[48%] min-w-0 flex-none items-center gap-1 text-[13px] tabular-nums',
          paused && 'opacity-60'
        )}
      >
        {shownStop !== null && (
          <>
            <span
              className={cn(
                'truncate',
                asks ? cn(STOP_INK[shownStop], 'font-medium') : 'text-muted-foreground'
              )}
            >
              {STOP_WORD[shownStop]}
            </span>
            <span aria-hidden="true">·</span>
          </>
        )}
        {title !== word && word !== '' && (
          <>
            <span className={cn('truncate', shownStop !== null && 'hidden min-[400px]:inline')}>
              {word}
            </span>
            <span
              aria-hidden="true"
              className={cn(shownStop !== null && 'hidden min-[400px]:inline')}
            >
              ·
            </span>
          </>
        )}
        <span className="flex-none">{ageLabel(facts.activeAt, now)}</span>
      </span>
    </button>
  )
}

/** One thing the phone can still do for the user (install, notifications): a quiet row. */
function Offer({
  hint,
  icon,
  label,
  onClick,
}: {
  icon: ReactNode
  label: string
  hint: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="bg-active text-foreground animate-in fade-in flex h-11 w-full items-center gap-3 rounded-[10px] px-3.5 text-left text-[15px] font-medium duration-200 active:opacity-70"
      onClick={onClick}
    >
      <span className="text-muted-foreground grid size-4 flex-none place-items-center">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      <span className="text-label flex-none truncate text-[13px] font-normal">{hint}</span>
    </button>
  )
}
