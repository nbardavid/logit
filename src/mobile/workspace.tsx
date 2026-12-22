// A workspace on the phone, laid out as the desktop: its chats in the middle (tabs when it has
// several, a composer pinned over the keyboard), the menu (the sidebar) behind the left
// button, its Report page and PR (Merge when ready) in a panel from the right. The chats run
// through the desktop's own `useChats`, over the link: what streams on the Mac streams here.
import { invoke } from '@tauri-apps/api/core'
import {
  ArrowUpIcon,
  ChevronDownIcon,
  FileTextIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  MenuIcon,
  PlusIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react'
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import type { HostList } from '../app/use-host'
import type { Reports } from '../app/use-reports'
import type { Catalog, Project, Workspace } from '../model/catalog'

import { type CardHandle, numbersOf, QuestionCard } from '../app/question-card'
import { reportTab } from '../app/report-view'
import { colourWord, workspaceFacts } from '../app/sidebar'
import { Dot } from '../app/status-dot'
import { Transcript } from '../app/transcript'
import { turnsEnded, useChats, useLiveChat } from '../app/use-chats'
import { useModels } from '../app/use-models'
import { initialChat, type Permission, questionsOf, toolSummary } from '../chat/model'
import { prHeadline, type PullRequest, toPullRequest } from '../git/pr'
import { DEFAULT_ACCOUNT } from '../model/accounts'
import { reportedModel } from '../model/agents'
import { firstTab, workspaceTabs } from './model'

interface Props {
  ws: Workspace
  project: Project
  catalog: Catalog
  hostList: HostList
  reports: Reports
  /** The Mac answers: offline, nothing can be sent. */
  online: boolean
  /** Opens the menu (the workspace list). */
  onMenu: () => void
  /** The right panel (Report and PR) is open. */
  side: boolean
  onSide: (open: boolean) => void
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
  banner,
  catalog,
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
      sent.current.has(id) || host.current.chats.some((h) => h.id === id && h.alive),
    modelOf: (reported, current) => reportedModel(reported, current, models),
    onArtifact: () => {},
    onAttention: () => {},
    // The phone keeps nothing: the Mac saves its chats' records itself.
    onRecord: () => {},
    onReport: (chat, live) => {
      if (live) reports.arrived(chat)
    },
    onSent: () => {},
  })

  // Once per screen: a reconnect or a new chat on the Mac builds a fresh screen (its key).
  const { restore } = chats
  useEffect(() => {
    restore(
      records.map((record) => ({ cwd: ws.path, record })),
      host.current.chats
    )
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the chats as they were on entry
  }, [restore])

  // The chat on screen: the one that waits on the user (its question is asked only there),
  // else the first. Picked once, the user's pick holds.
  const own = new Set(records.map((r) => r.id))
  const [waitingOnEntry] = useState(
    () => hostList.chats.find((h) => own.has(h.id) && h.waiting)?.id ?? null
  )
  const [picked, setPicked] = useState<string | null>(startOn === null ? null : `chat:${startOn}`)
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

  const { view } = chats
  useEffect(() => {
    if (chatId !== null) return view(chatId)
  }, [chatId, view])

  const chat = chats.chats.find((c) => c.record.id === chatId)
  // The chat on screen redraws on every line; the rest of the page only on what it shows.
  const liveState = useLiveChat(chats, chatId ?? '')
  const facts = workspaceFacts(ws, catalog.chats)
  const word = colourWord(ws.path)
  const title = ws.name === word ? (facts.task ?? ws.name) : ws.name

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
          <IconButton label="Menu" onClick={onMenu}>
            <MenuIcon className="size-[22px]" strokeWidth={1.75} />
          </IconButton>
          <button
            type="button"
            aria-label={`${title}: actions`}
            className="active:bg-active flex min-w-0 flex-1 flex-col rounded-lg px-1 py-0.5 text-left transition-colors duration-120"
            onClick={onActions}
          >
            <span className="text-foreground flex max-w-full items-center gap-1 text-[16px] leading-5 font-semibold">
              <span className="truncate">{title}</span>
              <ChevronDownIcon className="text-label size-4 flex-none" strokeWidth={2} />
            </span>
            <span className="text-label truncate text-[12px] leading-4">
              {project.name} · {word}
            </span>
          </button>
          <IconButton label="New chat" onClick={onNewChat}>
            <PlusIcon className="size-[22px]" strokeWidth={1.75} />
          </IconButton>
          <IconButton label="Report" onClick={() => onSide(true)}>
            <FileTextIcon className="size-[21px]" strokeWidth={1.75} />
            {(reports.has || pr.value !== null) && (
              <span className="bg-foreground absolute top-2.5 right-2.5 size-1.5 rounded-full" />
            )}
          </IconButton>
        </div>
        {tabs.length > 1 && <Tabs tabs={tabs} tab={tab} onTab={setPicked} />}
      </header>
      {banner}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {tab === 'chat:new' && (
          <Quiet>
            <span className="flex flex-col items-center gap-3">
              No chat here yet.
              <Button
                variant="outline"
                className="h-10 rounded-lg px-4 text-[15px]"
                disabled={!online}
                onClick={onNewChat}
              >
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
            online={online}
            onSend={async (text) => {
              sent.current.add(chatId)
              await chats.send(chatId, text)
            }}
            onAnswer={(permission, choice, answers) => {
              sent.current.add(chatId)
              void chats.answer(chatId, permission, choice, answers)
            }}
            onStop={() => chats.interrupt(chatId)}
          />
        )}
      </div>
      <Drawer side="right" open={side} label="Report" onClose={() => onSide(false)}>
        <div className="pt-safe flex h-12 flex-none items-center border-b pr-1 pl-4">
          <span className="text-foreground flex-1 text-[16px] font-semibold">Report</span>
          <IconButton label="Close" onClick={() => onSide(false)}>
            <XIcon className="size-[21px]" strokeWidth={1.75} />
          </IconButton>
        </div>
        {pr.value === null ? (
          <div className="flex h-12 flex-none items-center gap-2.5 border-b px-4">
            <GitPullRequestIcon className="text-label size-4 flex-none" />
            <span className="text-label flex-1 text-[14px]">No pull request</span>
            <Button
              variant="outline"
              size="sm"
              className="h-9 rounded-lg px-3.5 text-[15px]"
              disabled={!online}
              onClick={onAskPr}
            >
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

/** A 44px round touch target in a bar. */
export function IconButton({
  children,
  label,
  onClick,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className="text-foreground active:bg-active relative grid size-11 flex-none place-items-center rounded-full transition-colors duration-120"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/**
 * A panel over the screen from one side, as the desktop's sidebar and right panel: it slides in
 * over a veil, and a tap on the veil (or a swipe back, or the system's back) closes it. Kept
 * mounted, so what it shows stays where it was.
 */
export function Drawer({
  children,
  label,
  onClose,
  open,
  side,
}: {
  side: 'left' | 'right'
  open: boolean
  label: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <>
      <div
        aria-hidden
        className={cn(
          'absolute inset-0 z-20 bg-black/25 transition-opacity duration-200 ease-out',
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        )}
        onClick={onClose}
      />
      <aside
        aria-label={label}
        inert={!open}
        className={cn(
          'bg-background absolute inset-y-0 z-30 flex w-[min(86vw,380px)] flex-col transition-[transform,box-shadow] duration-260 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
          side === 'left' ? 'left-0' : 'right-0',
          open && 'translate-x-0 shadow-[0_0_32px_rgb(0_0_0/0.14)]',
          !open && side === 'left' && '-translate-x-full',
          !open && side === 'right' && 'translate-x-full'
        )}
      >
        {children}
      </aside>
    </>
  )
}

function Quiet({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground animate-in fade-in grid flex-1 place-items-center px-8 pb-24 text-center text-[15px] duration-160">
      {children}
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
    <div className="phone-scroll-x flex gap-1 overflow-x-auto px-4 pb-2.5" role="tablist">
      <div className="bg-active flex min-w-full gap-0.5 rounded-[9px] p-0.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === tab}
            className={cn(
              'h-8 min-w-0 flex-1 truncate rounded-[7px] px-3 text-center text-[14px] font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-160',
              t.id === tab
                ? 'bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_0.5px_rgb(0_0_0/0.06)]'
                : 'text-muted-foreground'
            )}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The workspace's PR, read on entry, after each turn and when the Mac comes back. */
function usePr(path: string, turns: number, online: boolean) {
  const [value, setValue] = useState<PullRequest | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!online) return
    let live = true
    invoke<string | null>('pr_view', { path }).then(
      (raw) => {
        if (live) setValue(raw === null ? null : toPullRequest(raw))
      },
      () => {
        // gh didn't answer: what showed stays.
      }
    )
    return () => {
      live = false
    }
  }, [path, turns, online, tick])
  return { refresh: () => setTick((n) => n + 1), value }
}

const PR_INK = {
  blocked: 'text-critical-ink',
  neutral: 'text-muted-foreground',
  ok: 'text-good-ink',
}

/**
 * The PR in one line under the header: its number, where it stands, and Merge when it can
 * go. Merge asks once in place ("Merge into main?"), then runs gh's merge on the Mac.
 */
function PrBar({
  online,
  onMerged,
  path,
  pr,
}: {
  pr: PullRequest
  path: string
  online: boolean
  onMerged: () => void
}) {
  const head = prHeadline(pr)
  const [step, setStep] = useState<'idle' | 'ask' | 'merging' | { error: string }>('idle')
  if (pr.state === 'Closed') return null
  const failing = pr.checks.some((c) => c.state === 'failing')
  const merge = async () => {
    setStep('merging')
    try {
      await invoke('pr_merge', { path })
      setStep('idle')
      onMerged()
    } catch (error) {
      setStep({ error: error instanceof Error ? error.message : String(error) })
    }
  }
  const asking = step === 'ask'
  return (
    <div className="border-b px-4">
      <div className="flex h-12 items-center gap-2.5">
        {head.icon === 'merged' ? (
          <GitMergeIcon className="text-merge size-4 flex-none" />
        ) : (
          <GitPullRequestIcon className="text-label size-4 flex-none" />
        )}
        <span className="text-foreground flex-none text-[15px] font-medium tabular-nums">
          #{pr.number}
        </span>
        <span className={cn('min-w-0 flex-1 truncate text-[14px]', PR_INK[head.tone])}>
          {asking ? `Into ${pr.base}${failing ? ', checks failing' : ''}?` : head.label}
        </span>
        {head.action === 'merge' && !asking && (
          <Button
            size="sm"
            className="bg-merge hover:bg-merge h-9 rounded-lg px-4 text-[15px] text-white"
            disabled={!online || step === 'merging'}
            onClick={() => setStep('ask')}
          >
            {step === 'merging' ? <Dot tone="working" /> : 'Merge'}
          </Button>
        )}
        {asking && (
          <span className="animate-in fade-in flex flex-none gap-2 duration-120">
            <Button
              variant="outline"
              size="sm"
              className="h-9 rounded-lg px-3.5 text-[15px]"
              onClick={() => setStep('idle')}
            >
              No
            </Button>
            <Button
              size="sm"
              className={cn(
                'h-9 rounded-lg px-4 text-[15px] text-white',
                failing ? 'bg-destructive hover:bg-destructive' : 'bg-merge hover:bg-merge'
              )}
              disabled={!online}
              onClick={() => void merge()}
            >
              Merge
            </Button>
          </span>
        )}
      </div>
      {typeof step === 'object' && (
        <p className="text-critical-ink -mt-1 pb-2.5 text-[13px] break-words">
          Couldn&rsquo;t merge: {step.error}
        </p>
      )}
    </div>
  )
}

/** Claude asks to use a tool: what it would run, then Deny, Always allow and Allow. */
function PermissionRow({
  cwd,
  disabled,
  onAnswer,
  permission,
}: {
  cwd: string
  permission: Permission
  disabled: boolean
  onAnswer: (choice: 'allow' | 'always' | 'deny') => void
}) {
  return (
    <div
      role="alertdialog"
      aria-label={`Allow ${permission.toolName}?`}
      className="animate-in fade-in slide-in-from-bottom-1 flex flex-col gap-2.5 border-t px-4 pt-3 pb-1 duration-200"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="grid h-5 w-3 flex-none place-items-center">
          <Dot tone="waiting" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-foreground text-[15px] font-medium">{permission.toolName}</span>
          <code className="text-foreground line-clamp-4 font-mono text-[13px] leading-[18px] whitespace-pre-wrap wrap-anywhere">
            {toolSummary(permission.toolName, permission.input, cwd) || permission.description}
          </code>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          className="h-10 flex-1 rounded-lg text-[15px]"
          disabled={disabled}
          onClick={() => onAnswer('deny')}
        >
          Deny
        </Button>
        {permission.suggestions.length > 0 && (
          <Button
            variant="secondary"
            className="h-10 flex-1 rounded-lg text-[15px]"
            disabled={disabled}
            onClick={() => onAnswer('always')}
          >
            Always allow
          </Button>
        )}
        <Button
          className="h-10 flex-1 rounded-lg text-[15px]"
          disabled={disabled}
          onClick={() => onAnswer('allow')}
        >
          Allow
        </Button>
      </div>
    </div>
  )
}

function ChatPane({
  chat,
  cwd,
  onAnswer,
  online,
  onSend,
  onStop,
  place,
}: {
  chat: ReturnType<typeof useChats>['chats'][number] | undefined
  cwd: string
  place: string
  online: boolean
  onSend: (text: string) => Promise<void>
  onAnswer: (
    permission: Permission,
    choice: 'allow' | 'always' | 'deny',
    answers?: Record<string, string>
  ) => void
  onStop: () => void
}) {
  const state = chat?.state ?? initialChat
  const permission = state.pending[0]
  const questions = permission ? questionsOf(permission) : null
  const working = state.status === 'working' || state.status === 'starting'
  const card = useRef<CardHandle | null>(null)
  const answer = useRef(onAnswer)
  answer.current = onAnswer
  const stopping = state.stopping
  const questionCard = useMemo(() => {
    const asked = permission ? questionsOf(permission) : null
    if (permission === undefined || asked === null) return null
    return (
      <QuestionCard
        key={permission.requestId}
        cwd={cwd}
        handle={card}
        permission={permission}
        questions={asked}
        disabled={stopping || !online}
        onAnswer={(choice, answers) => answer.current(permission, choice, answers)}
      />
    )
  }, [permission, stopping, online, cwd])

  return (
    <>
      <Transcript
        memory={chat?.record.id}
        cwd={cwd}
        place={place}
        state={state}
        blocked={false}
        question={questionCard}
      />
      <div className="pb-safe bg-background">
        {permission !== undefined && questions === null && (
          <PermissionRow
            cwd={cwd}
            permission={permission}
            disabled={stopping || !online}
            onAnswer={(choice) => onAnswer(permission, choice)}
          />
        )}
        <Composer
          online={online}
          working={working}
          stopping={stopping}
          question={questions !== null}
          card={card}
          onSend={onSend}
          onStop={onStop}
        />
      </div>
    </>
  )
}

/**
 * The prompt field: 16px (iOS zooms into anything smaller), growing to a third of the screen.
 * Return makes a new line, the button sends; while Claude works and the field is empty, the
 * button stops it. While a question waits, the field answers it: empty sends the picks, a
 * number picks, words are a free answer.
 */
function Composer({
  card,
  online,
  onSend,
  onStop,
  question,
  stopping,
  working,
}: {
  online: boolean
  working: boolean
  stopping: boolean
  question: boolean
  card: RefObject<CardHandle | null>
  onSend: (text: string) => Promise<void>
  onStop: () => void
}) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight / 3))}px`
  }, [draft])

  const text = draft.trim()
  const stop = working && text === '' && !question
  const submit = () => {
    if (!online) return
    if (stop) {
      onStop()
      return
    }
    setError(null)
    if (question && card.current) {
      const numbers = numbersOf(text)
      if (text === '') card.current.submit()
      else if (numbers !== null) card.current.numbers(numbers)
      else card.current.type(text)
      setDraft('')
      return
    }
    if (text === '') return
    setDraft('')
    onSend(text).catch((error_: unknown) => {
      setDraft((now) => (now === '' ? text : now))
      setError(error_ instanceof Error ? error_.message : String(error_))
    })
  }

  let placeholder = 'Message Claude'
  if (!online) placeholder = 'Your Mac is away'
  else if (question) placeholder = 'Or type an answer'
  else if (working) placeholder = 'Queue a message'

  return (
    <div className="px-3 pt-2">
      {error !== null && (
        <p className="text-critical-ink animate-in fade-in px-1 pb-1.5 text-[13px] duration-160">
          Couldn&rsquo;t send: {error}
        </p>
      )}
      <div
        className={cn(
          'bg-background focus-within:border-line-strong flex items-end gap-2 rounded-[22px] border py-1 pr-1 pl-4 transition-[border-color,opacity] duration-120',
          !online && 'opacity-60'
        )}
      >
        <textarea
          ref={field}
          rows={1}
          value={draft}
          disabled={!online}
          placeholder={placeholder}
          aria-label="Message"
          enterKeyHint="enter"
          className="placeholder:text-faint text-foreground min-h-[34px] flex-1 resize-none bg-transparent py-[7px] leading-5 outline-none select-text"
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button
          size="icon"
          aria-label={stop ? 'Stop' : 'Send'}
          className="size-[34px] flex-none rounded-full disabled:opacity-30"
          disabled={!online || (stop ? stopping : text === '' && !question)}
          onClick={submit}
        >
          {stop ? (
            <SquareIcon className="size-3.5 fill-current" />
          ) : (
            <ArrowUpIcon className="size-[18px]" strokeWidth={2.25} />
          )}
        </Button>
      </div>
    </div>
  )
}
