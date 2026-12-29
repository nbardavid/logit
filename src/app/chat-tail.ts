// A chat read by its end, as the phone does: the Mac sends the last part of it in one answer,
// and more when the reader scrolls up. The Mac's own window reads whole transcripts.
import type { ChatRecord } from '../model/catalog'

import {
  type ChatState,
  initialChat,
  reduceLine,
  replayTranscript,
  stopTools,
  type Turn,
} from '../chat/model'

/** The end of a chat, as `phone_chat` answers (src-tauri/src/remote/calls.rs). */
export interface ChatEnd {
  /** Its transcript, as it was when its Claude started. */
  before: string[]
  /** What that Claude said since. */
  replay: string[]
  /** Its stream goes on, on the channel given. */
  live: boolean
  /** How many lines the session's own transcript has. */
  historyLen: number
  /** There is more before what is here. */
  more: boolean
}

/**
 * Reads a chat's end, in about `room` characters; `onLine` takes its stream from there on, when
 * the Mac runs it. Null from a Mac too old to answer.
 */
export type ReadEnd = (record: ChatRecord, room: number, onLine?: object) => Promise<ChatEnd | null>

/** What a chat opens on: some tens of kilobytes once compressed. */
export const ROOM = 300_000
/** Each time the reader reaches the top, this many times more. */
export const MORE_ROOM = 6

export function stateOf(end: ChatEnd): ChatState {
  let state = replayTranscript(end.before)
  for (const line of end.replay) state = reduceLine(state, line)
  return state
}

/** A chat kept from an earlier visit, shown until the Mac says how it is now. */
export function keptState(end: ChatEnd, working: boolean): ChatState {
  const { turns } = stopTools(stateOf(end))
  return { ...initialChat, status: working ? 'working' : 'idle', turns }
}

/**
 * Two parts of one chat, joined: `older` up to the last turn both have, then the rest of `newer`,
 * which knows best what they share. `newer` alone when they share nothing (a chat cleared, or
 * one that went on too long meanwhile). `cut`: `newer` was cut, so its first turn may be the
 * prompt being answered, kept from further up: sharing that one alone would hide a hole.
 */
export function joinTurns(older: readonly Turn[], newer: readonly Turn[], cut = false): Turn[] {
  const fresh = new Map(newer.map((t) => [t.id, t]))
  const lone = cut && newer.length > 1 ? newer[0]?.id : undefined
  const at = older.findLastIndex((t) => t.id !== lone && fresh.has(t.id))
  if (at === -1) return [...newer]
  const head = older.slice(0, at + 1)
  const had = new Set(head.map((t) => t.id))
  // What only `older` has is over: a call left open there got its result in between.
  const over = stopTools({ ...initialChat, turns: head.filter((t) => !fresh.has(t.id)) }).turns
  const past = new Map(over.map((t) => [t.id, t]))
  return [
    ...head.map((t) => fresh.get(t.id) ?? past.get(t.id) ?? t),
    ...newer.filter((t) => !had.has(t.id)),
  ]
}
