// Under the last exchange while Claude works: what plays, what it does, for how long.
import { useEffect, useState } from 'react'

import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/utils'

import { type ChatState, formatDuration, liveStep } from '../chat/model'
import { BrailleSpinner } from './braille-spinner'
import { useLoaderChoice } from './loader-choice'

/** How long the turn has run, ticking each second; null when it is not known. */
function useElapsed(since: number | null): string | null {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (since === null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [since])
  return since === null ? null : formatDuration(Math.max(0, now - since))
}

export const SHIMMER =
  'animate-[shimmer_2.2s_linear_infinite] bg-[linear-gradient(90deg,var(--faint)_0%,var(--faint)_40%,var(--foreground)_50%,var(--faint)_60%,var(--faint)_100%)] bg-[length:300%_100%] bg-clip-text text-transparent'

/** Under the last exchange while Claude works: what it does now, for how long, how to stop. */
export function LiveLine({ cwd, state, watch }: { cwd: string; state: ChatState; watch: boolean }) {
  const { target, verb } = liveStep(state, cwd)
  const elapsed = useElapsed(state.startedAt)
  const loaders = useLoaderChoice()
  const stoppable = !watch && state.status === 'working' && !state.stopping
  const line = (
    <div className="flex h-7 min-w-0 items-center gap-2.5 text-base">
      <BrailleSpinner
        loader={verb === 'Thinking' ? loaders.thinking : loaders.working}
        className="text-faint text-md"
      />
      <span className={cn('flex min-w-0 items-baseline gap-1.5', SHIMMER)}>
        <span className="flex-none">{target === '' ? `${verb}…` : verb}</span>
        {target !== '' && <span className="truncate font-mono text-mono">{target}</span>}
      </span>
      {elapsed !== null && (
        <span className="text-label flex-none text-xs tabular-nums">{elapsed}</span>
      )}
      {stoppable && (
        <span className="text-label flex-none text-xs">
          <Kbd className="text-label">esc</Kbd> to stop
        </span>
      )}
    </div>
  )
  if (!state.compacting) return line
  // No progress is reported, only that it runs: an indeterminate bar, under the line.
  return (
    <div className="flex flex-col gap-1.5">
      {line}
      <div
        role="progressbar"
        aria-label="Compacting the conversation"
        className="bg-muted ml-6.5 h-1 w-48 overflow-hidden rounded-full"
      >
        <div className="bg-foreground/60 h-full w-2/5 animate-[sweep_1.4s_ease-in-out_infinite] rounded-full motion-reduce:animate-none" />
      </div>
    </div>
  )
}
