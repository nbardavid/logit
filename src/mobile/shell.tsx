// The phone's home: every workspace, "Needs you" first, then each project in sidebar order
// with its Parked group folded at its foot. A row opens its workspace, which slides in over
// the list; back (or the system's back) slides it out.
import { invoke } from '@tauri-apps/api/core'
import { BellIcon, ChevronRightIcon, DownloadIcon } from 'lucide-react'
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
import { promptInstall, useInstallOffer } from './install'
import { hostSignals, isIos, isStandalone, listSections, pushAllowed, showInstall } from './model'
import { fromB64 } from './pairing'
import { MacMark, StatusLine, useNetwork } from './status-bar'
import { WorkspaceScreen } from './workspace'

const NO_LIST: HostList = { chats: [], terms: [] }

/** `#w=<id>`: the workspace a notification (or the back stack) points at. */
const hashWorkspace = () => {
  const match = /^#w=(.+)$/.exec(location.hash)
  return match ? decodeURIComponent(match[1] ?? '') : null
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

  // The workspace on screen, and the one sliding out.
  const [openId, setOpenId] = useState<string | null>(null)
  const [closing, setClosing] = useState<string | null>(null)
  const reports = useReports(openId ?? undefined)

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
    if (online) feed.tell({ viewing: visible ? openId : null })
  }, [online, visible, openId, feed])

  // Navigation: opening pushes `#w=<id>`, so the system's back closes it.
  const open = (id: string) => {
    if (id === openId) return
    if (openId === null) history.pushState(null, '', `#w=${encodeURIComponent(id)}`)
    else history.replaceState(null, '', `#w=${encodeURIComponent(id)}`)
    setClosing(null)
    setOpenId(id)
  }
  const openRef = useRef(open)
  openRef.current = open
  const shown = useRef(openId)
  shown.current = openId
  useEffect(() => {
    // Opened on a notification (`#w=`): the list sits under it, as if tapped.
    const first = hashWorkspace()
    if (first !== null) {
      history.replaceState(null, '', location.pathname + location.search)
      openRef.current(first)
    }
    const onPop = () => {
      const next = hashWorkspace()
      const was = shown.current
      if (next === null && was !== null) {
        setClosing(was)
        setTimeout(() => setClosing((c) => (c === was ? null : c)), 220)
      }
      setOpenId(next)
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
  const order = useMemo(
    () =>
      listSections(catalog, {}).groups.flatMap((g) => [...g.rows, ...g.parked].map((r) => r.ws)),
    [catalog]
  )
  const signals = useMemo(() => hostSignals(catalog, hostList.chats), [catalog, hostList])
  const needs = needsOf({
    catalog,
    chats: [],
    here: openId,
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

  const screenId = openId ?? closing
  const screenWs = catalog.workspaces.find((w) => w.id === screenId)
  const screenProject = screenWs && projectOf(screenWs)
  const chatIds = catalog.chats
    .filter((c) => c.workspaceId === screenId)
    .map((c) => c.id)
    .join()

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
    />
  )

  return (
    <div className="bg-background relative h-full overflow-hidden">
      {/* Under a workspace, the list is out of reach (taps, focus, the screen reader). */}
      <div className="flex h-full flex-col" inert={openId !== null}>
        <header className="pt-safe flex-none">
          <div className="flex h-13 items-center gap-3 px-4">
            <h1 className="text-foreground flex-1 text-[22px] leading-7 font-bold tracking-[-0.01em]">
              logit
            </h1>
            <MacMark status={status} />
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
                  No workspaces yet. Start one on your Mac with ⌘N.
                </p>
              )}
            </>
          )}
        </main>
      </div>
      {screenWs !== undefined && screenProject !== undefined && (
        <div
          className={cn(
            'absolute inset-0 shadow-[-8px_0_24px_rgb(0_0_0/0.06)]',
            openId === null ? 'phone-pop' : 'phone-push'
          )}
        >
          <WorkspaceScreen
            key={`${screenWs.id}:${epoch}:${chatIds}`}
            ws={screenWs}
            project={screenProject}
            catalog={catalog}
            hostList={hostList}
            reports={reports}
            online={online}
            onBack={() => history.back()}
          />
        </div>
      )}
    </div>
  )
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
}) {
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
      onClick={onOpen}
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
