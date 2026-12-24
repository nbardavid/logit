import { Channel, invoke } from '@tauri-apps/api/core'
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { ChatRecord, Signal } from '../model/catalog'

import { parseCommand } from '../chat/commands'
import { grabLabel, splitGrabs } from '../chat/grab'
import { handoffText } from '../chat/handoff'
import { MCP, mcpAnswer, mcpLine, type McpRequest } from '../chat/mcp'
import {
  addNote,
  addShellTurn,
  appNote,
  blocksOf,
  type ChatState,
  contextLine,
  contextUsageLine,
  type Image,
  initialChat,
  initializeLine,
  interruptLine,
  newPublishes,
  type Permission,
  permissionLine,
  type Published,
  publishedArtifacts,
  reduceLine,
  replayTranscript,
  resolvePermission,
  runningAgents,
  sendTurn,
  shellContext,
  shellLine,
  shellsDone,
  STOP,
  STOP_TASK,
  stopTaskLine,
  UNQUEUE,
  unqueueLine,
  USAGE,
  userLine,
} from '../chat/model'
import { REPORT_TOOL, reportedSince } from '../chat/reports'
import { DEFAULT_ACCOUNT } from '../model/accounts'
import { PROVIDER_NAMES, providerOf } from '../model/agents'
import { chatFacts } from './beside'
import {
  earlierLines,
  historyBefore,
  historyLength,
  isExit,
  isLive,
  isSleep,
  readHistory,
  sentPrompt,
  settleUnqueue,
} from './chat-lines'
import { KEEP, keptLoaded, sizeOf } from './loaded-chats'
import { movedOn } from './needs'
import { signInChat } from './sign-in'
import { HOST_BLOCKED, type HostChat, LINK_LOST } from './use-host'

export interface ChatTab {
  record: ChatRecord
  cwd: string
  state: ChatState
  /** A turn ended that nobody has looked at yet. */
  unread: boolean
  /**
   * Unloaded (`unload`): its turns are gone from memory until it is shown again, and this keeps
   * what the sidebar reads of them (`movedOn`).
   */
  moved?: boolean
}

interface Hooks {
  /** The record changed (a title, a session id): the store keeps it for the next launch. */
  onRecord: (record: ChatRecord) => void
  /** A chat asks for permission, or finished a turn. */
  onAttention: (chat: ChatTab, kind: 'waiting' | 'done') => void
  /**
   * The chat published an artifact: `live` as it happens, or not (found in a replay or the
   * transcript, which must not pull it to the front).
   */
  onArtifact: (chat: ChatTab, artifact: Published, live: boolean) => void
  /** The chat wrote a report (logit's `report` tool): `live` as it happens, not in a replay. */
  onReport: (chat: ChatTab, live: boolean) => void
  /**
   * False while an old background host holds the chats: a second Claude would corrupt one. The
   * phone also says no for a chat no Claude runs until the user writes to it (`id`).
   */
  canStart: (id: string) => boolean
  /** The Claude account a Claude of this workspace runs as, `chosen` its chat's pick. */
  accountOf: (workspaceId: string, chosen?: string) => Promise<string>
  /** The record's model for the one Claude Code says it runs (see `reportedModel`). */
  modelOf: (reported: string, current: string) => string
  /** A prompt went out in this workspace: a paused one is taken back up. */
  onSent: (workspaceId: string) => void
}

const TITLE_LENGTH = 40

const oneLine = (text: string) => text.replaceAll(/\s+/g, ' ').trim()

/** A first prompt as a tab title: cut at a word before 40 characters, with an ellipsis. */
export function titleOf(text: string): string {
  const { grabs, text: words } = splitGrabs(text)
  const flat = oneLine(words) || grabs.map(grabLabel).join(', ')
  if (flat.length <= TITLE_LENGTH) return flat
  const cut = flat.slice(0, TITLE_LENGTH - 1)
  const word = cut.lastIndexOf(' ')
  return `${(word > TITLE_LENGTH / 2 ? cut.slice(0, word) : cut).replace(/[\s,.;:–—-]+$/, '')}…`
}

/** After launch, once the window has settled, and between two transcripts read ahead. */
const AHEAD_MS = 1500
const BREATH_MS = 120

/** Lines applied per render while a replay pours in. */
const SLICE = 400

/** The states cut to the turns that changed between them (same reference = untouched). */
function touched(before: ChatState, after: ChatState): [ChatState, ChatState] {
  if (before.turns === after.turns) return [before, before]
  const turns = after.turns.filter((t, i) => t !== before.turns[i])
  const ids = new Set(turns.map((t) => t.id))
  return [
    { ...before, turns: before.turns.filter((t) => ids.has(t.id)) },
    { ...after, turns },
  ]
}

/** The record, following a model Claude Code newly reports (`/model` typed, a resume). */
function followModel(c: ChatTab, state: ChatState, hooks: Hooks): ChatRecord {
  if (state.model === null || state.model === c.state.model) return c.record
  const model = hooks.modelOf(state.model, c.record.model)
  // An earlier session's, on the other assistant: the chat has moved on from it.
  if (providerOf(model) !== providerOf(c.record.model)) return c.record
  return model === c.record.model ? c.record : { ...c.record, model }
}

export function chatSignal(chat: ChatTab): Signal | null {
  if (chat.state.pending.length > 0) return 'waiting'
  // A sub-agent still at work keeps the chat working, its main turn over or not.
  if (chat.state.status === 'working' || runningAgents(chat.state).length > 0) return 'working'
  return chat.unread ? 'done' : null
}

/**
 * Native chats over Claude Code run headless in the background host, one process each. A chat
 * the host still runs is reattached at launch; one brought back from the store sleeps until
 * it is opened: then its transcript is read and Claude resumes it.
 */
export function useChats(hooks: Hooks) {
  /**
   * What the window around the chats reads (sidebar, tabs, needs, pages): a new list only when
   * one of those changes (`digest`), never for a word streamed in. The chat on screen reads
   * its own state live (`useLiveChat`).
   */
  const [chats, setShown] = useState<ChatTab[]>([])
  /** Each chat's `digest` as last shown to the window. */
  const digests = useRef(new Map<string, readonly unknown[]>())
  /** Who draws each chat live, by chat id. */
  const watchers = useRef(new Map<string, Set<() => void>>())
  const procs = useRef(new Map<string, Promise<void>>())
  /** Chats the host was running at launch, until they are reattached. */
  const hosted = useRef(new Map<string, HostChat>())
  /** Chats past their replay: only what arrives after it calls for attention. */
  const live = useRef(new Set<string>())
  /** What Claude is to be told of the user's actions, held while its turn runs (`tell`). */
  const held = useRef(new Map<string, string[]>())
  /** A cleared chat's old Claude, until it is gone: the new one waits for it. */
  const stopping = useRef(new Map<string, Promise<unknown>>())
  /** The Claude account each running chat was started as. */
  const accountOn = useRef(new Map<string, string>())
  /** The chat on screen (`view`): it is never unloaded. */
  const shown = useRef<string>(undefined)
  /** The chats shown last, then those read ahead, latest first (`keptLoaded`): they stay loaded. */
  const recent = useRef<string[]>([])
  /** How long each transcript read is, in characters. */
  const sizes = useRef(new Map<string, number>())
  /** Chats whose idle Claude the host stopped: the screen stays, the next prompt resumes it. */
  const asleep = useRef(new Set<string>())
  /**
   * Chats to read again whole (they were started, or went on, elsewhere): what shows stays until
   * the transcript and the replay are both in, then changes at once.
   */
  const stale = useRef(new Set<string>())
  /** Lines written with nothing to show for them: their echo from the host is not drawn. */
  const quiet = useRef(new Set<string>())
  /** Queued prompts being taken back, by request id: their answer says if Claude let go. */
  const unqueues = useRef(new Map<string, (cancelled: boolean) => void>())
  /** `/mcp`'s requests in flight, by request id. */
  const mcpWaiting = useRef(new Map<string, (answer: ReturnType<typeof mcpAnswer>) => void>())
  /** The chats as they are now (the window's list may be behind on what it does not read). */
  const latest = useRef({ chats: [] as ChatTab[], hooks })
  latest.current.hooks = hooks

  const setChats = useCallback((next: ChatTab[] | ((list: ChatTab[]) => ChatTab[])) => {
    const before = latest.current.chats
    const after = typeof next === 'function' ? next(before) : next
    latest.current.chats = after
    const was = new Map(before.map((c) => [c.record.id, c]))
    let window = after.length !== digests.current.size
    for (const c of after) {
      const id = c.record.id
      if (was.get(id) === c && digests.current.has(id)) continue
      for (const draw of watchers.current.get(id) ?? []) draw()
      const now = digest(c)
      const old = digests.current.get(id)
      if (old?.every((v, i) => v === now[i]) !== true) {
        digests.current.set(id, now)
        window = true
      }
    }
    if (window) {
      const ids = new Set(after.map((c) => c.record.id))
      for (const id of digests.current.keys()) if (!ids.has(id)) digests.current.delete(id)
      setShown(after)
    }
  }, [])

  /** For `useLiveChat`: a chat's state now, and a call each time it changes. */
  const live$ = useMemo<LiveChats>(
    () => ({
      get: (id) => latest.current.chats.find((c) => c.record.id === id)?.state,
      watch: (id, draw) => {
        const set = watchers.current.get(id) ?? new Set()
        set.add(draw)
        watchers.current.set(id, set)
        return () => {
          set.delete(draw)
          if (set.size === 0) watchers.current.delete(id)
        }
      },
    }),
    []
  )

  const edit = useCallback(
    (id: string, f: (chat: ChatTab) => ChatTab) => {
      setChats((list) =>
        list.map((c) => {
          if (c.record.id !== id) return c
          const next = f(c)
          if (next.record !== c.record) {
            const { record } = next
            queueMicrotask(() => latest.current.hooks.onRecord(record))
          }
          return next
        })
      )
    },
    [setChats]
  )

  // Lines in since the last frame, applied together by `flush`.
  const queuedRef = useRef<{ apply: (c: ChatTab) => ChatTab; id: string }[]>([])
  const flush = useCallback(
    function flush() {
      // A slice at a time: a long replay leaves the window answering between slices.
      const batch = queuedRef.current.splice(0, SLICE)
      if (batch.length === 0) return
      if (queuedRef.current.length > 0) setTimeout(flush, 0)
      setChats((list) =>
        list.map((c) => {
          let next = c
          for (const q of batch) if (q.id === c.record.id) next = q.apply(next)
          if (next.record !== c.record) {
            const { record } = next
            queueMicrotask(() => latest.current.hooks.onRecord(record))
          }
          return next
        })
      )
    },
    [setChats]
  )

  /**
   * Drops the turns of a chat no Claude runs and nobody looks at: a long one holds tens of
   * megabytes. Shown again, its transcript is read back, as at launch.
   */
  const unload = useCallback(
    (id: string) => {
      if (procs.current.has(id) || shown.current === id || recent.current.includes(id)) return
      asleep.current.delete(id)
      edit(id, (c) =>
        c.state.turns.length === 0 || c.state.status === 'exited'
          ? c
          : { ...c, moved: movedOn(c.state), state: { ...initialChat, status: 'idle' } }
      )
    },
    [edit]
  )

  const onLine = useCallback(
    (id: string, line: string) => {
      // Claude Code's own measure of the context, for the composer's meter: asked of a running
      // Claude only (never to wake one), after each turn and once it is there to answer.
      const measure = () =>
        queueMicrotask(() => {
          void invoke('chat_send', { id, line: contextUsageLine(`${USAGE}${crypto.randomUUID()}`) })
        })
      if (isLive(line)) {
        live.current.add(id)
        measure()
        return
      }
      // Put to sleep: nothing changes on screen, the next prompt resumes it. Off screen, its
      // transcript leaves memory too.
      if (isSleep(line)) {
        procs.current.delete(id)
        live.current.delete(id)
        asleep.current.add(id)
        unload(id)
        return
      }
      // Claude is gone: the next prompt (or a return to the chat) starts it again, resumed.
      if (isExit(line)) {
        procs.current.delete(id)
        live.current.delete(id)
      }
      const replaying = !live.current.has(id)
      const prompt = replaying ? null : sentPrompt(line)
      if (prompt && quiet.current.delete(prompt.uuid)) return
      if (line.includes(UNQUEUE)) settleUnqueue(line, unqueues.current)
      // `/mcp`'s answers go to its panel, never into the chat.
      const mcpAnswered = mcpAnswer(line)
      if (mcpAnswered) {
        mcpWaiting.current.get(mcpAnswered.requestId)?.(mcpAnswered)
        return
      }
      queuedRef.current.push({
        apply: (c: ChatTab) => {
          const reduced = reduceLine(c.state, line)
          // A prompt written on the other device: named, dated and timed as one from here.
          const theirs = prompt !== null && reduced !== c.state ? prompt : null
          const starts =
            theirs !== null && c.state.status !== 'working' && reduced.status === 'working'
          const state = starts ? { ...reduced, startedAt: Date.now() } : reduced
          const sessionId = state.sessionId ?? c.record.sessionId
          const followed = followModel(c, state, latest.current.hooks)
          const asked = state.pending.length > c.state.pending.length
          const finished = c.state.status === 'working' && state.status === 'idle'
          // `initialize` answered: a resumed chat holds its whole past before any new turn.
          const ready = /"request_id":\s*"init-/.test(line)
          if ((finished && !replaying) || ready) measure()
          const withSession =
            sessionId === followed.sessionId ? followed : { ...followed, sessionId }
          // A result just in: the workspace's age restarts (not for a replayed one).
          const names =
            theirs !== null &&
            c.record.title === 'New chat' &&
            theirs.text !== '' &&
            parseCommand(theirs.text) === null
          const record =
            (finished && !replaying) || theirs
              ? {
                  ...withSession,
                  activeAt: Date.now(),
                  ...(names && { title: titleOf(theirs.text) }),
                }
              : withSession
          if (theirs) {
            queueMicrotask(() => latest.current.hooks.onSent(c.record.workspaceId))
          }
          // A replay redraws what happened; the host's `unread` already says what was missed.
          const next = { ...c, record, state, unread: c.unread || (finished && !replaying) }
          if ((asked || finished) && !replaying) {
            queueMicrotask(() => latest.current.hooks.onAttention(next, asked ? 'waiting' : 'done'))
          }
          // Only the turns this line touched: the whole chat per line made a replay quadratic.
          const [was, now] = touched(c.state, state)
          for (const artifact of newPublishes(blocksOf(was), blocksOf(now))) {
            queueMicrotask(() => latest.current.hooks.onArtifact(next, artifact, !replaying))
          }
          if (reportedSince(blocksOf(was), blocksOf(now))) {
            queueMicrotask(() => latest.current.hooks.onReport(next, !replaying))
          }
          // A `!` command's output: into the conversation, for Claude's next prompt; held while
          // Claude works (Claude Code would slip it into a tool's result), sent once it is done.
          if (!replaying) {
            const told = shellsDone(was, now).map((b) =>
              shellContext(b.command, b.output ?? '', b.exitCode)
            )
            if (told.length > 0) held.current.set(id, [...(held.current.get(id) ?? []), ...told])
            const waiting = held.current.get(id) ?? []
            if (state.status !== 'working' && waiting.length > 0) {
              held.current.delete(id)
              for (const text of waiting) {
                queueMicrotask(() => void invoke('chat_send', { id, line: contextLine(text) }))
              }
            }
          }
          // Just compacted: measure what is left, so the meter drops at once.
          const emptied = c.state.context !== null || c.state.usage !== null
          if (emptied && state.context === null && state.usage === null && !replaying) measure()
          return next
        },
        id,
      })
      // A reattach replays thousands of lines: one render per frame, not one per line.
      if (queuedRef.current.length === 1) setTimeout(flush, 16)
    },
    [flush, unload]
  )

  /** Puts a transcript read back on screen, in place of what was there. */
  const showRead = useCallback(
    (id: string, replayed: ChatState) => {
      edit(id, (c) => {
        const next = {
          ...c,
          moved: undefined,
          record: followModel(c, replayed, latest.current.hooks),
          state: replayed,
        }
        // What it published before this window was here: listed, never brought forward.
        for (const artifact of publishedArtifacts(blocksOf(replayed))) {
          queueMicrotask(() => latest.current.hooks.onArtifact(next, artifact, false))
        }
        return next
      })
    },
    [edit]
  )

  /** Starts the chat's Claude if it is not running: resumed from its session when it has one. */
  const wake = useCallback(
    // Async, but nothing awaits before the process is recorded: two calls share one Claude.
    async (id: string): Promise<void> => {
      const known = procs.current.get(id)
      if (known) return known
      const chat = latest.current.chats.find((c) => c.record.id === id)
      if (!chat) throw new Error('no such chat')
      const { effort, sessionId, workspaceId } = chat.record
      const host = hosted.current.get(id)
      hosted.current.delete(id)
      const whole = stale.current.delete(id)
      const start = async () => {
        await stopping.current.get(id)
        // Let go of meanwhile (closed, cleared, the phone's line dropped): not this one's to start.
        const mine = () => {
          if (procs.current.get(id) !== proc) throw new Error('the chat was reloaded')
        }
        const [history, before] = await Promise.all([
          sessionId === null ? [] : readHistory(sessionId, workspaceId).catch(() => []),
          earlierLines(chat.record),
        ])
        mine()
        sizes.current.set(id, sizeOf(history) + sizeOf(before))
        // The host replays everything since Claude started: the transcript gives what came before.
        const lines = host ? historyBefore(history, host.historyLen) : history
        // The transcript says which model the session was on last: it resumes on that one.
        const replayed = replayTranscript([...before, ...lines])
        const { model } = followModel(chat, replayed, latest.current.hooks)
        // Started again after it ended: the chat on screen stays as it is (its last error
        // too), and takes prompts again.
        const slept = asleep.current.delete(id)
        const revived = !whole && (chat.state.status === 'exited' || slept)
        if (whole && host) {
          // Shown as it was until its replay is in (`caught`).
        } else if (revived) {
          edit(id, (c) =>
            c.state.status === 'exited' ? { ...c, state: { ...c.state, status: 'idle' } } : c
          )
        } else if (sessionId !== null || before.length > 0) {
          showRead(id, replayed)
        }
        // Read-only until then: the transcript shows, nothing runs.
        if (!latest.current.hooks.canStart(id)) throw new Error(HOST_BLOCKED)
        const channel = new Channel<string>()
        let caught: string[] | null = whole && host ? [] : null
        /** The transcript and the replay in one state, in place of what showed. */
        const swap = (replay: readonly string[], over: boolean) => {
          let state = replayed
          for (const line of replay) state = reduceLine(state, line)
          edit(id, (c) => {
            const next = {
              ...c,
              moved: undefined,
              record: followModel(c, state, latest.current.hooks),
              state: over ? { ...state, status: 'idle' as const } : state,
            }
            for (const artifact of publishedArtifacts(blocksOf(state))) {
              queueMicrotask(() => latest.current.hooks.onArtifact(next, artifact, false))
            }
            return next
          })
        }
        // A cleared chat's old Claude may still speak: only this one's lines count.
        channel.onmessage = (line) => {
          if (procs.current.get(id) !== proc) return
          if (caught === null) {
            onLine(id, line)
            return
          }
          // Gone between the host's list and now: read, and asleep.
          const over = isExit(line) || isSleep(line)
          if (!over && !isLive(line)) {
            caught.push(line)
            return
          }
          const replay = caught
          caught = null
          swap(replay, over)
          if (over) {
            procs.current.delete(id)
            asleep.current.add(id)
            unload(id)
          } else onLine(id, line)
        }
        const account = host
          ? (host.account ?? DEFAULT_ACCOUNT)
          : await latest.current.hooks.accountOf(chat.record.workspaceId, chat.record.account)
        mine()
        accountOn.current.set(id, account)
        const begin = {
          account,
          cwd: chat.cwd,
          effort,
          historyLen: historyLength(lines),
          model,
          resume: sessionId,
        }
        await invoke('chat_open', { id, onLine: channel, start: host ? null : begin })
        if (!host) await invoke('chat_send', { id, line: initializeLine(`init-${id}`) })
      }
      const proc = start()
      procs.current.set(id, proc)
      proc.catch((error: unknown) => {
        if (procs.current.get(id) !== proc) return
        // The next prompt tries again.
        procs.current.delete(id)
        const message = error instanceof Error ? error.message : String(error)
        // Held by an old host: the transcript stays, read-only; the bar above says why.
        const errors = message === HOST_BLOCKED || LINK_LOST.has(message) ? [] : [message]
        edit(id, (c) => ({ ...c, state: { ...c.state, errors, status: 'exited' } }))
      })
      return proc
    },
    [edit, onLine, showRead, unload]
  )

  /**
   * The transcripts of sleeping chats, latest first, read before anyone asks: the first click on
   * one finds it drawn. No Claude starts; opened, it wakes as a chat put to sleep does.
   */
  const readAhead = useCallback(
    async (ids: readonly string[]) => {
      for (const id of ids) {
        const asleepNow = () => {
          const chat = latest.current.chats.find((c) => c.record.id === id)
          const running = procs.current.has(id) || hosted.current.has(id)
          return running || chat?.state.turns.length !== 0 ? undefined : chat.record
        }
        const record = asleepNow()
        // Codex reads its own by starting: only when asked.
        if (record === undefined || record.sessionId === null) continue
        if (providerOf(record.model) === 'codex') continue
        if (recent.current.length >= KEEP) return
        const [history, before] = await Promise.all([
          readHistory(record.sessionId, record.workspaceId).catch(() => []),
          earlierLines(record),
        ])
        // Opened, or another session's, meanwhile.
        if (history.length === 0 || asleepNow()?.sessionId !== record.sessionId) continue
        sizes.current.set(id, sizeOf(history) + sizeOf(before))
        const order = [...recent.current.filter((r) => r !== id), id]
        if (keptLoaded(order, (r) => sizes.current.get(r) ?? 0).includes(id)) {
          recent.current = order
          asleep.current.add(id)
          showRead(id, replayTranscript([...before, ...history]))
        }
        await new Promise((resolve) => setTimeout(resolve, BREATH_MS))
      }
    },
    [showRead]
  )

  /**
   * The chat is on screen: its Claude runs, and what it finished is read. Left, it stays
   * loaded among the last shown (`keptLoaded`); past them, it unloads when no Claude runs (or later,
   * when its Claude goes to sleep).
   */
  const view = useCallback(
    (id: string) => {
      shown.current = id
      const order = [id, ...recent.current.filter((r) => r !== id)]
      recent.current = keptLoaded(order, (r) => sizes.current.get(r) ?? 0)
      const kept = new Set(recent.current)
      for (const old of order) if (!kept.has(old)) unload(old)
      void wake(id).catch(() => {})
      return () => {
        if (shown.current === id) shown.current = undefined
      }
    },
    [wake, unload]
  )

  const write = useCallback(
    async (id: string, line: string) => {
      await wake(id)
      await invoke('chat_send', { id, line })
    },
    [wake]
  )

  /**
   * Joins chats the host runs: the one on screen first (`view`), the others one at a time behind
   * it, so its transcript never waits in line behind ten others.
   */
  const attach = useCallback(
    (alive: readonly HostChat[], after = 300) => {
      if (alive.length === 0) return
      for (const h of alive) hosted.current.set(h.id, h)
      const onScreen = alive.find((h) => h.id === shown.current)
      if (onScreen) void wake(onScreen.id).catch(() => {})
      const rest = async () => {
        for (const h of alive) {
          if (hosted.current.has(h.id)) await wake(h.id).catch(() => {})
        }
      }
      setTimeout(() => void rest(), after)
    },
    [wake]
  )

  /**
   * Chats saved by an earlier launch: those the host still runs reattach, the rest sleep. `ahead`:
   * those whose transcript may be read before they are opened, latest first.
   */
  const restore = useCallback(
    (
      records: { record: ChatRecord; cwd: string }[],
      host: HostChat[],
      ahead: readonly string[] = []
    ) => {
      const list = records.map(({ cwd, record }) => ({
        cwd,
        record,
        state: { ...initialChat, status: 'idle' as const },
        unread: host.some((h) => h.id === record.id && h.unread),
      }))
      setChats(list)
      attach(host.filter((h) => h.alive && list.some((c) => c.record.id === h.id)))
      if (ahead.length > 0) setTimeout(() => void readAhead(ahead), AHEAD_MS)
    },
    [attach, readAhead, setChats]
  )

  /** Chats the host runs that this window does not hold: started, or woken, on another device. */
  const follow = useCallback(
    (host: readonly HostChat[]) => {
      const news = host.filter(
        (h) =>
          h.alive &&
          !procs.current.has(h.id) &&
          !hosted.current.has(h.id) &&
          latest.current.chats.some((c) => c.record.id === h.id)
      )
      for (const h of news) stale.current.add(h.id)
      attach(news, 0)
    },
    [attach]
  )

  /**
   * The phone's chats, as the Mac now has them, changed in place: one opened there joins, one
   * closed there goes, a name follows. Nothing is started nor stopped.
   */
  const sync = useCallback(
    (records: readonly { record: ChatRecord; cwd: string }[], host: readonly HostChat[]) => {
      const known = new Map(latest.current.chats.map((c) => [c.record.id, c]))
      const list = records.map(({ cwd, record }): ChatTab => {
        const c = known.get(record.id)
        if (c === undefined) {
          const unread = host.some((h) => h.id === record.id && h.unread)
          return { cwd, record, state: { ...initialChat, status: 'idle' }, unread }
        }
        // While it streams, the chat knows its session before the Mac has saved it.
        const sessionId = procs.current.has(record.id)
          ? (c.record.sessionId ?? record.sessionId)
          : record.sessionId
        const next = { ...record, sessionId }
        return c.cwd === cwd && JSON.stringify(next) === JSON.stringify(c.record)
          ? c
          : { ...c, cwd, record: next }
      })
      const ids = new Set(list.map((c) => c.record.id))
      for (const id of known.keys()) {
        if (ids.has(id)) continue
        for (const map of [procs, hosted, live, held, stale, asleep]) map.current.delete(id)
      }
      const same =
        list.length === latest.current.chats.length &&
        list.every((c, i) => c === latest.current.chats[i])
      if (!same) setChats(list)
      attach(host.filter((h) => h.alive && ids.has(h.id) && !known.has(h.id)))
      follow(host.filter((h) => known.has(h.id)))
    },
    [attach, follow, setChats]
  )

  /**
   * The phone's line dropped and is back: every stream was cut with it. The chat on screen and
   * those that run are read again, the screen staying as it is until they are; the rest unload.
   */
  const resync = useCallback(
    (host: readonly HostChat[]) => {
      procs.current.clear()
      hosted.current.clear()
      live.current.clear()
      queuedRef.current = []
      recent.current = shown.current === undefined ? [] : [shown.current]
      const alive = new Set(host.filter((h) => h.alive).map((h) => h.id))
      for (const c of latest.current.chats) if (!alive.has(c.record.id)) unload(c.record.id)
      follow(host)
      const id = shown.current
      if (id === undefined || alive.has(id)) return
      stale.current.add(id)
      void wake(id).catch(() => {})
    },
    [follow, unload, wake]
  )

  const add = useCallback(
    (record: ChatRecord, cwd: string) => {
      const chat = { cwd, record, state: initialChat, unread: false }
      setChats((list) => [...list, chat])
      latest.current.hooks.onRecord(record)
      void wake(record.id)
      return record.id
    },
    [setChats, wake]
  )

  const create = useCallback(
    (workspaceId: string, cwd: string, agent: { model: string; effort: string }) =>
      add(
        {
          createdAt: Date.now(),
          effort: agent.effort,
          id: crypto.randomUUID(),
          model: agent.model,
          sessionId: null,
          title: 'New chat',
          workspaceId,
        },
        cwd
      ),
    [add]
  )

  /** An earlier session in a new tab: its transcript shows, then Claude resumes it. */
  const openSession = useCallback(
    (workspaceId: string, cwd: string, sessionId: string, title: string) =>
      add(
        {
          createdAt: Date.now(),
          // Claude Code's own defaults, as `claude --resume` would.
          effort: '',
          id: crypto.randomUUID(),
          model: '',
          sessionId,
          // Whole: the tab truncates it, and shows it in full on hover.
          title: oneLine(title) || 'New chat',
          workspaceId,
        },
        cwd
      ),
    [add]
  )

  /**
   * Stops the chat's process; the chat on screen stays as it is, and its next `wake` starts
   * one again from its record, as for a chat woken from sleep.
   */
  const halt = useCallback((id: string) => {
    const proc = procs.current.get(id)
    procs.current.delete(id)
    hosted.current.delete(id)
    accountOn.current.delete(id)
    const stopped = (proc ?? Promise.resolve())
      .catch(() => {})
      .then(async () => invoke('chat_stop', { id }))
      .catch(() => {})
    stopping.current.set(id, stopped)
    asleep.current.add(id)
  }, [])

  /**
   * Before a prompt: an idle chat whose account is no longer the one it should run as (picked
   * in its footer, the project changed accounts, or this one is full) starts again on the right one, resumed
   * from its transcript, which every account shares.
   */
  const moveAccount = useCallback(
    async (id: string) => {
      const chat = latest.current.chats.find((c) => c.record.id === id)
      if (chat?.state.status !== 'idle' || chat.record.sessionId === null) return
      const proc = procs.current.get(id)
      const host = hosted.current.get(id)
      const have = proc ? accountOn.current.get(id) : host && (host.account ?? DEFAULT_ACCOUNT)
      if (have === undefined) return
      const want = await latest.current.hooks.accountOf(
        chat.record.workspaceId,
        chat.record.account
      )
      if (want === have) return
      halt(id)
      // The same session on another account: the chat on screen stays as it is (the prompt
      // just sent included), as for a chat woken from sleep.
      await wake(id)
    },
    [halt, wake]
  )

  /** Sends a prompt: settles once the host has it, rejecting with its error. */
  const send = useCallback(
    async (id: string, text: string, images: readonly Image[] = []) => {
      // The account check reads the chat as it is (idle) before the prompt makes it work,
      // and the prompt shows at once: only the write waits for a move.
      const moved = moveAccount(id).catch(() => {})
      const uuid = crypto.randomUUID()
      edit(id, (c) => {
        queueMicrotask(() => latest.current.hooks.onSent(c.record.workspaceId))
        // The first real prompt names the tab; a command or an image alone does not.
        const names = c.record.title === 'New chat' && text !== '' && parseCommand(text) === null
        const record = {
          ...c.record,
          activeAt: Date.now(),
          ...(names && { title: titleOf(text) }),
        }
        const state = sendTurn(c.state, text, uuid, images)
        // A prompt that starts a turn starts its clock; a queued one waits for its own.
        const started = c.state.status === 'working' ? {} : { startedAt: Date.now() }
        return { ...c, record, state: { ...state, ...started } }
      })
      await moved
      // Claude Code fills in its own session id; an empty one is accepted.
      return write(id, userLine(text, null, uuid, images))
    },
    [edit, moveAccount, write]
  )

  /** Answers a permission or a question: settles once the host has it, as `send`. */
  const answer = useCallback(
    async (
      id: string,
      permission: Permission,
      choice: 'allow' | 'always' | 'deny',
      answers?: Record<string, string>
    ) => {
      edit(id, (c) => ({ ...c, state: resolvePermission(c.state, permission.requestId) }))
      return write(id, permissionLine(permission, choice, answers))
    },
    [edit, write]
  )

  /**
   * Takes back prompts Claude has queued and not started yet: true for each it let go of
   * (gone from the queue), false for one it had already taken.
   */
  const unqueue = useCallback(
    async (id: string, uuids: readonly string[]): Promise<boolean[]> =>
      Promise.all(
        uuids.map(
          async (uuid) =>
            new Promise<boolean>((resolve) => {
              const requestId = `${UNQUEUE}${uuid}`
              // An old Claude that never answers keeps the prompt.
              const timer = setTimeout(() => settle(false), 3000)
              const settle = (cancelled: boolean) => {
                clearTimeout(timer)
                unqueues.current.delete(requestId)
                resolve(cancelled)
              }
              unqueues.current.set(requestId, settle)
              void write(id, unqueueLine(uuid))
            })
        )
      ),
    [write]
  )

  /** A `!` command: run in the chat's worktree by Claude Code, shown with its output. */
  const shell = useCallback(
    (id: string, command: string) => {
      const uuid = crypto.randomUUID()
      edit(id, (c) => ({
        ...c,
        record: { ...c.record, activeAt: Date.now() },
        state: addShellTurn(c.state, command, uuid),
      }))
      void write(id, shellLine(command, uuid))
    },
    [edit, write]
  )

  /**
   * Tells Claude of something the user did in the app (a merge…), without a turn: it reads it
   * with the next prompt. Held while Claude works, sent when its turn ends.
   */
  const tell = useCallback(
    (id: string, text: string) => {
      const chat = latest.current.chats.find((c) => c.record.id === id)
      if (chat?.state.status === 'working') {
        held.current.set(id, [...(held.current.get(id) ?? []), text])
        return
      }
      void write(id, contextLine(text)).catch(() => {})
    },
    [write]
  )

  /** Esc: says "Stopping…" at once; the turn's result ends it. */
  const interrupt = useCallback(
    (id: string) => {
      edit(id, (c) =>
        c.state.status === 'working' ? { ...c, state: { ...c.state, stopping: true } } : c
      )
      void write(id, interruptLine(`${STOP}${crypto.randomUUID()}`))
    },
    [edit, write]
  )

  /** Stops one of the chat's sub-agents or background shells; its task event says it ended. */
  const stopTask = useCallback(
    (id: string, taskId: string) =>
      void write(id, stopTaskLine(`${STOP_TASK}${crypto.randomUUID()}`, taskId)),
    [write]
  )

  /** Asks Claude Code what fills the context; its answer lands in `state.usage`. */
  const askUsage = useCallback(
    (id: string) => void write(id, contextUsageLine(`${USAGE}${crypto.randomUUID()}`)),
    [write]
  )

  /**
   * One of `/mcp`'s requests, written to the chat's Claude (woken if asleep): its answer, or a
   * rejection with what Claude Code said. Signing in waits on nothing but the auth URL.
   */
  const mcp = useCallback(
    async (id: string, request: McpRequest) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const requestId = `${MCP}${crypto.randomUUID()}`
        const timer = setTimeout(() => settle(null), 30_000)
        const settle = (answer: ReturnType<typeof mcpAnswer>) => {
          clearTimeout(timer)
          mcpWaiting.current.delete(requestId)
          if (answer === null) reject(new Error('Claude Code did not answer. Try again.'))
          else if (answer.ok) resolve(answer.answer)
          else reject(new Error(answer.error))
        }
        mcpWaiting.current.set(requestId, settle)
        write(id, mcpLine(requestId, request)).catch((error: unknown) =>
          settle({ error: String(error), ok: false, requestId })
        )
      }),
    [write]
  )

  const rename = useCallback(
    (id: string, title: string) => edit(id, (c) => ({ ...c, record: { ...c.record, title } })),
    [edit]
  )

  /** A `/model` or `/effort` typed shows as sent; one picked elsewhere as a faint `note`. */
  const command = useCallback(
    (id: string, text: string, note: string | undefined) => {
      if (note === undefined) {
        void send(id, text)
        return
      }
      const uuid = crypto.randomUUID()
      quiet.current.add(uuid)
      edit(id, (c) => ({ ...c, state: addNote(c.state, note, uuid) }))
      void write(id, userLine(text, null, uuid))
    },
    [edit, send, write]
  )

  /** The model for the rest of this chat, and for its resumes. `default` is Claude Code's. */
  const setModel = useCallback(
    (id: string, model: string, note?: string) => {
      edit(id, (c) => ({ ...c, record: { ...c.record, model: model === 'default' ? '' : model } }))
      command(id, `/model ${model}`, note)
    },
    [command, edit]
  )

  const setEffort = useCallback(
    (id: string, effort: string, note?: string) => {
      edit(id, (c) => ({ ...c, record: { ...c.record, effort } }))
      // An empty effort is Claude Code's own choice: `auto`.
      command(id, `/effort ${effort || 'auto'}`, note)
    },
    [command, edit]
  )

  /**
   * The account this chat runs as from its next prompt (`moveAccount`), none for its project's
   * pick; a faint line says so.
   */
  const setAccount = useCallback(
    (id: string, account: string | undefined, note: string) =>
      edit(id, (c) => {
        const { account: _, ...rest } = c.record
        const record = account === undefined ? rest : { ...rest, account }
        return { ...c, record, state: addNote(c.state, note, crypto.randomUUID()) }
      }),
    [edit]
  )

  /** A fresh session in the same tab; the old one stays on disk for `/resume`. */
  const clear = useCallback(
    (id: string) => {
      const proc = procs.current.get(id)
      procs.current.delete(id)
      hosted.current.delete(id)
      live.current.delete(id)
      const stopped = (proc ?? Promise.resolve())
        .catch(() => {})
        .then(async () => invoke('chat_stop', { id }))
        .catch(() => {})
      stopping.current.set(id, stopped)
      const reset = (c: ChatTab): ChatTab =>
        c.record.id === id
          ? { ...c, record: { ...c.record, sessionId: null }, state: initialChat, unread: false }
          : c
      // `wake` reads the record at once: no session, no resume.
      edit(id, reset)
      void wake(id).catch(() => {})
    },
    [edit, wake]
  )

  /**
   * Another assistant for a chat (Claude ↔ Codex), or false when the pick keeps this one. A chat
   * that has not talked starts again on the new one. One that talked goes on in the same tab:
   * its transcript stays, a line says where it moved, and the new assistant is told the
   * conversation so far before the next prompt.
   */
  const switchAssistant = useCallback(
    (id: string, agent: { effort: string; model: string }) => {
      const chat = latest.current.chats.find((c) => c.record.id === id)
      if (!chat || providerOf(agent.model) === providerOf(chat.record.model)) return false
      const { effort, model } = agent
      const name = PROVIDER_NAMES[providerOf(model)]
      if (chat.record.sessionId === null && !chat.state.turns.some((t) => t.role === 'user')) {
        edit(id, (c) => ({ ...c, record: { ...c.record, effort, model } }))
        clear(id)
        return true
      }
      if (chat.state.status === 'working') {
        const note = `Stop this turn (Esc) to move the chat to ${name}`
        edit(id, (c) => ({ ...c, state: addNote(c.state, note, crypto.randomUUID()) }))
        return true
      }
      const told = handoffText(chat.state, name)
      halt(id)
      edit(id, (c) => {
        const { sessionId } = c.record
        const earlier = [...(c.record.earlier ?? []), ...(sessionId === null ? [] : [sessionId])]
        const record = { ...c.record, earlier, effort, model, sessionId: null }
        const shown = addNote(c.state, `Continued with ${name}`, crypto.randomUUID())
        // The meter starts again with the new assistant's first answer.
        const state = { ...shown, context: null, model: null, sessionId: null, usage: null }
        return { ...c, record, state }
      })
      void write(id, contextLine(appNote(told))).catch(() => {})
      return true
    },
    [clear, edit, halt, write]
  )

  /**
   * Signs the chat's assistant in again (logit's sign-in window); once in, it starts again and
   * the prompt that failed goes out once more in place of the failed exchange.
   */
  const signIn = useCallback(
    async (id: string) => {
      const record = latest.current.chats.find((c) => c.record.id === id)?.record
      if (!record) return
      await signInChat(record)
      const chat = latest.current.chats.find((c) => c.record.id === id)
      if (!chat) return
      halt(id)
      const at = chat.state.turns.findLastIndex((t) => t.role === 'user')
      const blocks = chat.state.turns[at]?.blocks ?? []
      const text = blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('')
      const images = blocks.flatMap((b) =>
        b.kind === 'image' ? [{ data: b.data, mediaType: b.mediaType }] : []
      )
      const again = text !== '' || images.length > 0
      edit(id, (c) => ({
        ...c,
        state: {
          ...c.state,
          errors: [],
          status: c.state.status === 'exited' ? 'idle' : c.state.status,
          turns: again ? c.state.turns.slice(0, at) : c.state.turns,
        },
      }))
      if (again) void send(id, text, images)
      else void wake(id).catch(() => {})
    },
    [edit, halt, send, wake]
  )

  const seen = useCallback(
    (id: string) => {
      if (latest.current.chats.some((c) => c.record.id === id && c.unread)) {
        edit(id, (c) => ({ ...c, unread: false }))
      }
    },
    [edit]
  )

  /** Stops the process; the tab goes. */
  const close = useCallback(
    (id: string) => {
      const proc = procs.current.get(id)
      procs.current.delete(id)
      live.current.delete(id)
      setChats((list) => list.filter((c) => c.record.id !== id))
      void proc
        ?.catch(() => {})
        .then(async () => invoke('chat_stop', { id }))
        .catch(() => {})
    },
    [setChats]
  )

  return useMemo(
    () => ({
      answer,
      askUsage,
      chats,
      clear,
      close,
      create,
      follow,
      interrupt,
      live$,
      mcp,
      openSession,
      rename,
      restore,
      resync,
      seen,
      send,
      setAccount,
      setEffort,
      setModel,
      shell,
      signIn,
      stopTask,
      switchAssistant,
      sync,
      tell,
      unqueue,
      view,
      wake,
    }),
    [
      answer,
      askUsage,
      stopTask,
      chats,
      clear,
      close,
      create,
      follow,
      interrupt,
      live$,
      mcp,
      openSession,
      rename,
      restore,
      resync,
      seen,
      send,
      setAccount,
      setEffort,
      setModel,
      shell,
      signIn,
      switchAssistant,
      sync,
      tell,
      unqueue,
      view,
      wake,
    ]
  )
}

/**
 * What the window around a chat reads of it, as values compared one by one: the sidebar's
 * signal, the tabs' titles, the needs and pages (a question, a report, turns ended). Streamed
 * text changes none of them.
 */
function digest(c: ChatTab): readonly unknown[] {
  const s = c.state
  const tools = s.turns.flatMap((t) => t.blocks.filter((b) => b.kind === 'tool'))
  const answered = (name: string) =>
    tools.filter((b) => b.name === name && b.result !== undefined).length
  return [
    c.record,
    c.cwd,
    c.unread,
    c.moved,
    s.status,
    s.pending,
    s.queued,
    s.commands,
    s.errors,
    runningAgents(s).length,
    s.turns.filter((t) => t.end !== undefined).length,
    movedOn(s),
    // What the right panel's rule reads (beside.ts).
    JSON.stringify(chatFacts(s)),
    answered(REPORT_TOOL),
    answered('AskUserQuestion'),
  ]
}

export interface LiveChats {
  get: (id: string) => ChatState | undefined
  watch: (id: string, draw: () => void) => () => void
}

/** A chat's state, live: what draws it redraws on every line it gets, and nothing else does. */
export function useLiveChat(chats: { live$: LiveChats }, id: string): ChatState | undefined {
  const { live$ } = chats
  const watch = useCallback((draw: () => void) => live$.watch(id, draw), [live$, id])
  return useSyncExternalStore(watch, () => live$.get(id))
}

/** Turns ended by a workspace's chats: the PR is read again after each (Claude may open it). */
export const turnsEnded = (chats: readonly ChatTab[], workspaceId: string | undefined) =>
  chats
    .filter((c) => c.record.workspaceId === workspaceId)
    .reduce((n, c) => n + c.state.turns.filter((t) => t.end !== undefined).length, 0)
