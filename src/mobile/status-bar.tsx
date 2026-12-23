// Where the Mac stands, under the list's header: nothing while all is well, one quiet line
// while it connects, can't be reached or the phone has no network. The header's own mark is
// the "Mac" dot beside the title.
import { useEffect, useState } from 'react'

import { Collapse } from '@/components/ui/collapse'
import { cn } from '@/lib/utils'

import type { LinkStatus } from './transport'

import { Dot } from '../app/status-dot'
import { statusLine } from './model'

/** The phone's own network, as the browser reports it. */
export function useNetwork(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/** The small mark by the title: green online, the loader while it dials, grey when away. */
export function MacMark({ status }: { status: LinkStatus }) {
  let label = 'Mac away'
  if (status === 'online') label = 'Mac connected'
  else if (status === 'connecting') label = 'Connecting'
  return (
    <span className="text-label flex h-6 items-center gap-1.5 text-touch-xs" aria-label={label}>
      <span className="grid size-3 place-items-center">
        {status === 'connecting' ? (
          <Dot tone="working" />
        ) : (
          <Dot tone={status === 'online' ? 'done' : 'idle'} />
        )}
      </span>
      Mac
    </span>
  )
}

/** A reconnect of a second says nothing: the screen stays as it is. Bad news shows at once. */
function useCalm(line: ReturnType<typeof statusLine>) {
  const [slow, setSlow] = useState(false)
  const passing = line !== null && !line.stale
  useEffect(() => {
    if (!passing) return
    const timer = setTimeout(() => setSlow(true), 1200)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [passing])
  return passing && !slow ? null : line
}

/** The line itself; it folds away (height and fade) when the Mac is back. */
export function StatusLine({
  network,
  now,
  status,
}: {
  status: LinkStatus
  now: number
  network: boolean
}) {
  const line = useCalm(statusLine(status, now, network))
  // The last words stay while the row folds, so it never empties before it closes.
  const [last, setLast] = useState(line)
  if (line !== null && (last?.text !== line.text || last.stale !== line.stale)) setLast(line)
  return (
    <Collapse open={line !== null} aria-live="polite">
      <div
        className={cn(
          'flex h-8 items-center gap-2 px-4 text-touch-xs',
          last?.stale === true ? 'text-critical-ink' : 'text-muted-foreground'
        )}
      >
        {last !== null && (
          <span className="grid size-3 flex-none place-items-center">
            <Dot tone={last.stale ? 'failing' : 'working'} />
          </span>
        )}
        <span className="truncate">{last?.text}</span>
      </div>
    </Collapse>
  )
}
