// A workspace on the phone, laid out as the desktop: its chats in the middle (tabs when it has
// several, a composer pinned over the keyboard), the menu (the sidebar) behind the left
// button, its Report page and PR (Merge when ready) in a panel from the right. The chats run
// through the desktop's own `useChats`, over the link: what streams on the Mac streams here.
import { invoke } from '@tauri-apps/api/core'
import {
  ChevronDownIcon,
  FileTextIcon,
  GitPullRequestIcon,
  MenuIcon,
  PlusIcon,
  XIcon,
} from 'lucide-react'
import {
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Pressable } from '@/components/ui/pressable'
import { Segmented } from '@/components/ui/segmented'
import { Arrive } from '@/lib/presence'

import type { HostList } from '../app/use-host'
import type { Reports } from '../app/use-reports'
import type { Catalog, Project, Workspace } from '../model/catalog'

import { wentOn } from '../app/chat-lines'
import { type ChatEnd, ROOM } from '../app/chat-tail'
import { reportTab } from '../app/report-view'
import { colourWord } from '../app/sidebar'
import { turnsEnded, useChats, useLiveChat } from '../app/use-chats'
import { useModels } from '../app/use-models'
import { DEFAULT_ACCOUNT } from '../model/accounts'
import { reportedModel } from '../model/agents'
import { ChatPane } from './chat'
import { keepChat, keptChat } from './kept-chats'
import { firstTab, shownName, workspaceTabs } from './model'
import { Drawer, Quiet } from './panels'
import { PrBar, usePr } from './pr'

/** What a Mac from before `phone_chat` answers: its chats are read whole. */
const REFUSED = 'not available on the phone'

/** A chat's end, from the Mac; kept here for the next visit. */
async function readEnd(
  record: Catalog['chats'][number],
  room: number,
  onLine?: object
): Promise<ChatEnd | null> {
  const earlier = record.earlier ?? []
  try {
    const end = await invoke<ChatEnd>('phone_chat', {
      earlier: earlier.map((session, i) => ({ note: wentOn(record, i), session })),
      id: record.id,
      onLine: onLine ?? null,
      room,
      sessionId: record.sessionId,
      workspaceId: record.workspaceId,
    })
    if (room === ROOM) void keepChat(record.id, end)
    return end
  } catch (error) {
    if (error === REFUSED) return null
    throw error
  }
}

const NO_CHATS: HostList['chats'] = []

interface Props {
  ws: Workspace
  project: Project
  catalog: Catalog
  /** null until the Mac has said what it runs: no chat is read before. */
  hostList: HostList | null
  /** How many times the link came back: each time, the chats are read again. */
  epoch: number
  reports: Reports
  /** The Mac answers right now. */
  online: boolean
  /** The Mac can't be reached: nothing can be sent. A moment's reconnect is not that. */
  away: boolean
  /** Opens the menu (the workspace list). */
  onMenu: () => void
  /** The right panel (Report and PR) is open. */
  side: boolean
  onSide: (open: boolean) => void
  sidePanel: Ref<HTMLElement>
  /** What the phone says about the Mac (connecting, unreachable), under the header. */
  banner?: ReactNode
  /** The chat to show first (one just made from the phone). */
  startOn?: string | null
  /** The workspace's menu (rename, park, delete…). */
  onActions: () => void
  /** A new chat here, made on the Mac. */
  onNewChat: () => void
  /** Has the workspace's chat open its PR. */
  onAskPr: () => void
}

export function WorkspaceScreen({
  away,
  banner,
  catalog,
  epoch,
  hostList,
  onActions,
  onAskPr,
  online,
  onMenu,
  onNewChat,
  onSide,
  project,
  reports,
  side,
  sidePanel,
  startOn = null,
  ws,
}: Props) {
  const records = useMemo(
    () =>
      catalog.chats
        .filter((c) => c.workspaceId === ws.id)
        .toSorted((a, b) => a.createdAt - b.createdAt),
    [catalog.chats, ws.id]
  )
  const { models } = useModels()
  // A Claude starts only for a chat the host already runs, or one the user writes to: reading
  // a sleeping chat on the phone loads its transcript and starts nothing on the Mac.
  const sent = useRef(new Set<string>())
  const host = useRef(hostList)
  host.current = hostList
  const chats = useChats({
    accountOf: async (_workspace, chosen) => chosen ?? project.accounts?.[0] ?? DEFAULT_ACCOUNT,
    canStart: (id) =>
      sent.current.has(id) || (host.current?.chats ?? NO_CHATS).some((h) => h.id === id && h.alive),
    modelOf: (reported, current) => reportedModel(reported, current, models),
    onArtifact: () => {},
    onAttention: () => {},
    // The phone keeps nothing: the Mac saves its chats' records itself.
    onRecord: () => {},
    onReport: (chat, live) => {
      if (live) reports.arrived(chat)
    },
    onSent: () => {},
    readEnd,
  })

  // As the Mac has them: a chat opened, closed, named or woken there follows here, in place.
  const { preview, resync, sync, view } = chats
  const ran = hostList?.chats ?? NO_CHATS
  useEffect(() => {
    sync(
      records.map((record) => ({ cwd: ws.path, record })),
      ran
    )
  }, [records, ran, sync, ws.path])
  // The link came back: every stream was cut with it.
  const [entered] = useState(epoch)
  useEffect(() => {
    if (epoch !== entered) resync(host.current?.chats ?? NO_CHATS)
  }, [epoch, entered, resync])

  // The chat on screen: the one that waits on the user (its question is asked only there),
  // else the first. Picked once, the user's pick holds.
  const own = new Set(records.map((r) => r.id))
  const [waitingOnEntry] = useState(() => ran.find((h) => own.has(h.id) && h.waiting)?.id ?? null)
  const [picked, setPicked] = useState<string | null>(startOn === null ? null : `chat:${startOn}`)
  // One just made from here comes on screen.
  const [started, setStarted] = useState(startOn)
  if (started !== startOn) {
    setStarted(startOn)
    if (startOn !== null) setPicked(`chat:${startOn}`)
  }
  const tabs = workspaceTabs(false, records)
  const tab =
    picked !== null && tabs.some((t) => t.id === picked) ? picked : firstTab(tabs, waitingOnEntry)
  // The page on screen is read (its cue goes); it is read no more once the panel closes.
  const watch = useRef(reports.watch)
  watch.current = reports.watch
  useLayoutEffect(() => {
    watch.current(side)
    return () => watch.current(false)
  }, [side])
  const chatId = tab.startsWith('chat:') && tab !== 'chat:new' ? tab.slice(5) : null

  const known = hostList !== null
  const held = chatId !== null && chats.chats.some((c) => c.record.id === chatId)
  useEffect(() => {
    if (chatId !== null && held && known) return view(chatId)
  }, [chatId, held, known, view])

  // As this phone last read it, until the Mac answers.
  useEffect(() => {
    if (chatId === null || !held) return
    let live = true
    void keptChat(chatId).then((end) => {
      const h = host.current?.chats.find((c) => c.id === chatId)
      if (live && end !== null) preview(chatId, end, h?.working === true)
    })
    return () => {
      live = false
    }
  }, [chatId, held, preview])

  /** Something the user does in a chat may start its Claude; only while it goes out. */
  const acting = async (id: string, run: () => Promise<void>) => {
    sent.current.add(id)
    try {
      await run()
    } finally {
      sent.current.delete(id)
    }
  }

  const chat = chats.chats.find((c) => c.record.id === chatId)
  // The chat on screen redraws on every line; the rest of the page only on what it shows.
  const liveState = useLiveChat(chats, chatId ?? '')
  const word = colourWord(ws.path)
  const title = shownName(ws, catalog.chats)

  const pr = usePr(ws.path, turnsEnded(chats.chats, ws.id), online)
  const report =
    side && reports.has
      ? reportTab(
          { entry: reports.entry, has: reports.has, retry: reports.retry },
          chats.chats,
          pr.value,
          (id) => {
            setPicked(`chat:${id}`)
            onSide(false)
          },
          { colour: word, project: project.name },
          false
        )
      : null

  return (
    <div className="bg-background relative flex h-full flex-col overflow-hidden">
      <header className="pt-safe border-b">
        <div className="flex h-12 items-center gap-1 px-1">
          <IconButton label="Menu" size="icon-touch" variant="touch" tip={false} onClick={onMenu}>
            <MenuIcon />
          </IconButton>
          <Pressable
            aria-label={`${title}: actions`}
            className="active:bg-active flex min-w-0 flex-1 flex-col rounded-lg px-1 py-0.5"
            onClick={onActions}
          >
            <span className="text-foreground flex max-w-full items-center gap-1 text-touch-lg leading-5 font-semibold">
              <span className="truncate">{title}</span>
              <ChevronDownIcon className="text-label size-4 flex-none" />
            </span>
            <span className="text-label truncate text-touch-xs">
              {project.name} · {word}
            </span>
          </Pressable>
          <IconButton
            label="New chat"
            size="icon-touch"
            variant="touch"
            tip={false}
            disabled={away}
            onClick={onNewChat}
          >
            <PlusIcon />
          </IconButton>
          <IconButton
            label="Report"
            size="icon-touch"
            className="relative"
            variant="touch"
            tip={false}
            onClick={() => onSide(true)}
          >
            <FileTextIcon />
            {(reports.has || pr.value !== null) && (
              <span className="bg-foreground absolute top-2.5 right-2.5 size-1.5 rounded-full" />
            )}
          </IconButton>
        </div>
        {tabs.length > 1 && <Tabs tabs={tabs} tab={tab} onTab={setPicked} />}
      </header>
      {banner}
      <Arrive
        on={tab}
        at={[0, tabs.findIndex((t) => t.id === tab)]}
        className="relative flex min-h-0 flex-1 flex-col"
      >
        {tab === 'chat:new' && (
          <Quiet>
            <span className="flex flex-col items-center gap-3">
              No chat here yet.
              <Button variant="outline" size="touch" disabled={away} onClick={onNewChat}>
                New chat
              </Button>
            </span>
          </Quiet>
        )}
        {chatId !== null && (
          <ChatPane
            key={chatId}
            cwd={ws.path}
            place={title}
            chat={chat && liveState ? { ...chat, state: liveState } : chat}
            chatId={chatId}
            away={away}
            hasPast={records.some((r) => r.id === chatId && r.sessionId !== null)}
            onSend={async (text, images) =>
              acting(chatId, async () => chats.send(chatId, text, images))
            }
            onUnqueue={async (ids) => chats.unqueue(chatId, ids)}
            onAnswer={(permission, choice, answers) => {
              // A refusal is the link's: the chat is read again with it, question included.
              acting(chatId, async () => chats.answer(chatId, permission, choice, answers)).catch(
                () => {}
              )
            }}
            onStop={() => chats.interrupt(chatId)}
            onEarlier={async () => chats.earlier(chatId)}
          />
        )}
      </Arrive>
      <Drawer
        side="right"
        panel={sidePanel}
        open={side}
        label="Report"
        onClose={() => onSide(false)}
      >
        <div className="pt-safe flex h-12 flex-none items-center border-b pr-1 pl-4">
          <span className="text-foreground flex-1 text-touch-lg font-semibold">Report</span>
          <IconButton
            label="Close"
            size="icon-touch"
            variant="touch"
            tip={false}
            onClick={() => onSide(false)}
          >
            <XIcon />
          </IconButton>
        </div>
        {pr.value === null ? (
          <div className="flex h-12 flex-none items-center gap-2.5 border-b px-4">
            <GitPullRequestIcon className="text-label size-4 flex-none" />
            <span className="text-label flex-1 text-touch">No pull request</span>
            <Button variant="outline" size="touch" disabled={away} onClick={onAskPr}>
              Ask for PR
            </Button>
          </div>
        ) : (
          <PrBar pr={pr.value} path={ws.path} online={online} onMerged={pr.refresh} />
        )}
        <div className="flex min-h-0 flex-1 flex-col pt-2">
          {reports.has ? (
            (report?.body ?? <Quiet>Reading the page…</Quiet>)
          ) : (
            <Quiet>No task page yet.</Quiet>
          )}
        </div>
      </Drawer>
    </div>
  )
}

/** Report and the chats: a segmented control under the title, scrolling sideways when long. */
function Tabs({
  onTab,
  tab,
  tabs,
}: {
  tabs: { id: string; label: string }[]
  tab: string
  onTab: (id: string) => void
}) {
  return (
    <div className="phone-scroll-x overflow-x-auto px-4 pb-2.5">
      <Segmented
        touch
        label="Chats"
        options={tabs.map((t) => ({ label: t.label, value: t.id }))}
        value={tab}
        onChange={onTab}
      />
    </div>
  )
}
