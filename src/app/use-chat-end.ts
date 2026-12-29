// The phone's way into a chat: its end first, in one answer, then more of its past as the reader
// scrolls up; and, until the Mac answers, what this phone last read of it.
import { Channel } from '@tauri-apps/api/core'
import { type RefObject, useCallback, useRef } from 'react'

import type { ChatState } from '../chat/model'
import type { ChatRecord } from '../model/catalog'
import type { ChatTab, Hooks } from './use-chats'

import { withGoing } from '../chat/going'
import { providerOf } from '../model/agents'
import { type ChatEnd, joinTurns, keptState, MORE_ROOM, ROOM, stateOf } from './chat-tail'

/** The record, following a model Claude Code newly reports (`/model` typed, a resume). */
export function followModel(c: ChatTab, state: ChatState, hooks: Hooks): ChatRecord {
  if (state.model === null || state.model === c.state.model) return c.record
  const model = hooks.modelOf(state.model, c.record.model)
  // An earlier session's, on the other assistant: the chat has moved on from it.
  if (providerOf(model) !== providerOf(c.record.model)) return c.record
  return model === c.record.model ? c.record : { ...c.record, model }
}

type Latest = RefObject<{ chats: ChatTab[]; hooks: Hooks }>

export function useChatEnd(
  edit: (id: string, f: (chat: ChatTab) => ChatTab) => void,
  latest: Latest,
  /** Prompts on their way to the host, by id. */
  going: RefObject<ReadonlySet<string>>
) {
  /**
   * The chat's end, null where chats are read whole. Its stream (`streams`) waits until what was
   * read is on screen: `go` hands over what came meanwhile, then every line as it comes.
   */
  const readFirst = useCallback(
    async (record: ChatRecord, streams: boolean, onLine: (line: string) => void) => {
      const { readEnd } = latest.current.hooks
      if (readEnd === undefined) return { end: null, go: () => {} }
      let early: string[] | null = []
      const stream = new Channel<string>()
      stream.onmessage = (line) => {
        if (early === null) onLine(line)
        else early.push(line)
      }
      const end = await readEnd(record, ROOM, streams ? stream : undefined)
      const go = () => {
        const waiting = early ?? []
        early = null
        for (const line of waiting) onLine(line)
      }
      return { end, go }
    },
    [latest]
  )

  /** Puts a chat's end just read on screen, under what was already read of its past. */
  const showEnd = useCallback(
    (id: string, end: ChatEnd) => {
      const read = stateOf(end)
      edit(id, (c) => {
        const turns = joinTurns(c.state.turns, read.turns, end.more)
        return {
          ...c,
          // Something older is on screen already: it knows whether there is more before it.
          more: turns.length > read.turns.length ? c.more : end.more,
          moved: undefined,
          record: followModel(c, read, latest.current.hooks),
          state: withGoing({ ...read, turns }, c.state, going.current),
        }
      })
    },
    [edit, going, latest]
  )

  /** How much of each chat's past was asked for, once it is more than its end. */
  const rooms = useRef(new Map<string, number>())
  /** The reader reached the top: more of the chat's past comes in above. */
  const earlier = useCallback(
    async (id: string) => {
      const record = latest.current.chats.find((c) => c.record.id === id)?.record
      const { readEnd } = latest.current.hooks
      if (record === undefined || readEnd === undefined) return
      const room = (rooms.current.get(id) ?? ROOM) * MORE_ROOM
      const end = await readEnd(record, room)
      if (end === null) return
      rooms.current.set(id, room)
      const { turns } = stateOf(end)
      edit(id, (c) => ({
        ...c,
        more: end.more,
        state: { ...c.state, turns: joinTurns(turns, c.state.turns) },
      }))
    },
    [edit, latest]
  )

  /** A chat as this phone last read it, shown until the Mac answers. */
  const preview = useCallback(
    (id: string, end: ChatEnd, working: boolean) =>
      edit(id, (c) =>
        c.state.turns.length > 0
          ? c
          : { ...c, more: end.more, state: { ...c.state, ...keptState(end, working) } }
      ),
    [edit]
  )

  return { earlier, preview, readFirst, showEnd }
}
