// The workspace's PR on the phone: where it stands, and Merge when it can go.
import { invoke } from '@tauri-apps/api/core'
import { CheckIcon, GitMergeIcon, GitPullRequestIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorLine } from '@/components/ui/error-line'
import { Fold, Morph } from '@/lib/presence'
import { cn } from '@/lib/utils'

import { Dot } from '../app/status-dot'
import { MERGED_MS } from '../cards/pr-store'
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
  const [step, setStep] = useState<'idle' | 'ask' | 'merging' | 'merged' | { error: string }>(
    'idle'
  )
  if (pr.state === 'Closed') return null
  const failing = pr.checks.some((c) => c.state === 'failing')
  const merge = async () => {
    setStep('merging')
    try {
      await invoke('pr_merge', { path })
      setStep('merged')
      await new Promise((done) => setTimeout(done, MERGED_MS))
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
        <span className="text-foreground flex-none text-touch font-medium tabular-nums">
          #{pr.number}
        </span>
        <span className={cn('min-w-0 flex-1 truncate text-touch', PR_INK[head.tone])}>
          {asking ? `Into ${pr.base}${failing ? ', checks failing' : ''}?` : head.label}
        </span>
        {head.action === 'merge' && !asking && (
          <Button
            size="touch"
            variant="merge"
            disabled={!online || step === 'merging'}
            aria-disabled={step === 'merged' || undefined}
            onClick={() => step !== 'merged' && setStep('ask')}
          >
            <Morph on={typeof step === 'string' ? step : 'idle'}>
              {step === 'merging' && <Dot tone="working" />}
              {step === 'merged' && <CheckIcon className="draw" />}
              {step === 'merged' && 'Merged'}
              {step !== 'merging' && step !== 'merged' && 'Merge'}
            </Morph>
          </Button>
        )}
        {asking && (
          <span className="animate-in fade-in flex flex-none gap-2 duration-120">
            <Button variant="outline" size="touch" onClick={() => setStep('idle')}>
              No
            </Button>
            <Button
              size="touch"
              variant={failing ? 'destructive' : 'merge'}
              disabled={!online}
              onClick={() => void merge()}
            >
              Merge
            </Button>
          </span>
        )}
      </div>
      <Fold>
        {typeof step === 'object' && (
          <ErrorLine touch className="-mt-1 pb-2.5">
            Couldn&rsquo;t merge: {step.error}
          </ErrorLine>
        )}
      </Fold>
    </div>
  )
}
