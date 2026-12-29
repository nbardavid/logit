// A chat's end, as the Mac answers the phone (`phone_chat`). `?cut`: a long past, read as it is
// scrolled up to.
import type { HostChat } from '../app/use-host'

import { historyBefore, isLive } from '../app/chat-lines'
import { type ChatEnd, ROOM } from '../app/chat-tail'

/** The last `n` of sixty exchanges, as a transcript (`?cut`). */
const longPast = (n: number) =>
  Array.from({ length: 60 }, (_, i) => i + 1)
    .slice(-n)
    .flatMap((i) => [
      JSON.stringify({
        message: { content: `Earlier question ${i}`, role: 'user' },
        type: 'user',
        uuid: `past-${i}`,
      }),
      JSON.stringify({
        message: {
          content: [
            { text: `Answer ${i}. ${'It goes on for a while. '.repeat(12)}`, type: 'text' },
          ],
          id: `past-answer-${i}`,
        },
        type: 'assistant',
      }),
    ])

export function phoneChat(
  args: Record<string, unknown>,
  host: readonly HostChat[],
  whole: string[],
  replay: string[]
): ChatEnd {
  const hosted = host.find((c) => c.id === args.id && c.alive)
  const long = new URLSearchParams(location.search).has('cut')
  const more = long && Number(args.room) <= ROOM
  const own = hosted ? historyBefore(whole, hosted.historyLen) : whole
  return {
    before: [...(long ? longPast(more ? 3 : 60) : []), ...own],
    historyLen: whole.length,
    live: hosted !== undefined && args.onLine !== null,
    more,
    replay: hosted ? replay.filter((l) => !isLive(l)) : [],
  }
}
