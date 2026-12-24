// A clip's notes as moments, on the clock of whoever watches: a moment shorter than its note
// takes to read is held on its last picture for what is missing, so that clock runs a little
// longer than the film's. Everything the player draws and seeks is on it.
import type { ClipNote } from './types'

/** Subtitles' own pace, in characters a second, after a moment to look down at them. */
const PACE = 16
const GLANCE = 0.9
/** Close enough to a moment's end to be there: under two frames of a film. */
export const EDGE = 0.06

/** How long a note takes to read, in seconds. */
export const readingTime = (text: string) => GLANCE + text.length / PACE

export interface Moment {
  text: string
  /** Where it is in the film, in seconds. */
  from: number
  to: number
  /** Where it is for who watches, its hold counted. */
  start: number
  end: number
}

/**
 * The moments of a film `length` seconds long (0: not known yet), in order. The first stands
 * from the film's first picture; a note past the end has nothing to show, but is still read.
 */
export function momentsOf(notes: readonly ClipNote[], length: number): Moment[] {
  const list = notes.toSorted((a, b) => a.at - b.at)
  const end = length > 0 ? length : Infinity
  let start = 0
  return list.map(({ at, text }, i) => {
    const from = i === 0 ? 0 : Math.min(at, end)
    const read = readingTime(text)
    const next = list[i + 1]?.at ?? (length > 0 ? length : from + read)
    const to = Math.max(from, Math.min(next, end))
    const moment = { end: start + Math.max(to - from, read), from, start, text, to }
    start = moment.end
    return moment
  })
}

/** Which moment `watched` is in: the last one once it is over. */
export function momentAt(moments: readonly Moment[], watched: number): number {
  const i = moments.findIndex((m) => watched < m.end)
  return i === -1 ? moments.length - 1 : i
}

/** The film's picture at `watched`. */
export function filmTime(m: Moment, watched: number): number {
  return Math.min(m.to, m.from + Math.max(0, watched - m.start))
}

/** Where moment `m` stands still, what it says having happened. */
export const stillOf = (m: Moment) => Math.max(m.start, m.end - EDGE)

/** One beat of playing: where the watcher is after `dt` seconds, and whether the film runs. */
export interface Beat {
  watched: number
  /** The film waits on its picture while the note is read. */
  held: boolean
  over: boolean
}

/** `film`: the film's own position, which leads while it runs; `ended`: it has no more. */
export function beat(
  moments: readonly Moment[],
  watched: number,
  dt: number,
  film: number,
  ended: boolean
): Beat {
  const i = momentAt(moments, watched)
  const m = moments[i]
  if (m === undefined) return { held: false, over: true, watched }
  // A film a little shorter than it says has still shown its last moment whole.
  const shown = film >= m.to - EDGE || (ended && i === moments.length - 1)
  if (!shown) {
    const at = m.start + Math.max(0, film - m.from)
    return { held: false, over: false, watched: Math.min(at, m.end - EDGE / 2) }
  }
  const at = Math.max(watched + dt, m.start + (m.to - m.from) - EDGE)
  if (at < m.end) return { held: m.end - at > EDGE, over: false, watched: at }
  if (i === moments.length - 1) return { held: true, over: true, watched: m.end }
  return { held: false, over: false, watched: m.end }
}
