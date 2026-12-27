// Two states of one chat side by side: what one has that the other lacks.
import type { ChatState, Turn } from './model'

/** A transcript just read, with the prompts of `shown` still on their way to the host. */
export function withGoing(
  read: ChatState,
  shown: ChatState,
  going: ReadonlySet<string>
): ChatState {
  const has = new Set([...read.turns, ...read.queued].map((t) => t.id))
  const left = (turns: readonly Turn[]) => turns.filter((t) => going.has(t.id) && !has.has(t.id))
  const [turns, queued] = [left(shown.turns), left(shown.queued)]
  if (turns.length + queued.length === 0) return read
  return {
    ...read,
    queued: [...read.queued, ...queued],
    startedAt: shown.startedAt,
    status: 'working',
    turns: [...read.turns, ...turns],
  }
}

/** The states cut to the turns that changed between them (same reference = untouched). */
export function touched(before: ChatState, after: ChatState): [ChatState, ChatState] {
  if (before.turns === after.turns) return [before, before]
  const turns = after.turns.filter((t, i) => t !== before.turns[i])
  const ids = new Set(turns.map((t) => t.id))
  return [
    { ...before, turns: before.turns.filter((t) => ids.has(t.id)) },
    { ...after, turns },
  ]
}
