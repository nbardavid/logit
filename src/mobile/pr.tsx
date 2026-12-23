// The workspace's PR on the phone: where it stands, and Merge when it can go.
import { invoke } from '@tauri-apps/api/core'
import { GitMergeIcon, GitPullRequestIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { Dot } from '../app/status-dot'
import { prHeadline, type PullRequest, toPullRequest } from '../git/pr'

/** Each workspace's PR as last read, by folder: back on it, it shows at once. */
const read = new Map<string, PullRequest | null>()

/** Whether a workspace is known to have a PR. */
export const hasPr = (path: string) => (read.get(path) ?? null) !== null

/** The workspace's PR, read on entry, after each turn and when the Mac comes back. */
export function usePr(path: string, turns: number, online: boolean) {
  const [value, setValue] = useState<PullRequest | null>(() => read.get(path) ?? null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!online) return
    let live = true
    invoke<string | null>('pr_view', { path }).then(
      (raw) => {
        const pr = raw === null ? null : toPullRequest(raw)
        read.set(path, pr)
        if (live) setValue(pr)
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
export function PrBar({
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
