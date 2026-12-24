// Which chats keep their transcript in memory: going to one of them reads nothing.

/** Chats whose transcript stays loaded, shown or not: going to one is instant. */
export const KEEP = 24
/** The last few stay whatever their length; past them, this many characters of transcript. */
const KEEP_ANYWAY = 6
const ROOM = 60_000_000

/** Of chats, latest first, those that stay loaded, by how long each transcript is. */
export function keptLoaded(ids: readonly string[], size: (id: string) => number): string[] {
  let room = ROOM
  return ids.filter((id, i) => {
    room -= size(id)
    return i < KEEP_ANYWAY || (i < KEEP && room >= 0)
  })
}

/** How long a transcript is, in characters. */
export const sizeOf = (lines: readonly string[]) => lines.reduce((n, l) => n + l.length, 0)
