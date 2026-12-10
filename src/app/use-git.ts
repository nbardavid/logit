import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'

import { onPrMerged, seedPr } from '../cards/pr-store'
import { prRecheckMs, type PullRequest, toPullRequest } from '../git/pr'
import { prRef } from '../git/pr-link'

export interface BranchState {
  branch: string | null
  upstream: boolean
  remote: boolean
  ahead: number
  behind: number
}

export interface FileChange {
  path: string
  status: string
  untracked: boolean
  /** Some of it is in the index; some of it is only in the working tree. Both can hold. */
  staged: boolean
  unstaged: boolean
  add: number | null
  del: number | null
}

const ACTIVE_MS = 4000
// ponytail: every other workspace is re-read on one slow timer; watch the files if it gets costly.
const OTHERS_MS = 30_000
// GitHub settles in a few reads; past that, the slow poll takes over.
const FAST_READS = 20
// Every other worktree's PR, read ahead so arriving on one shows it at once.
const AHEAD_MS = 5 * 60_000
const FOCUS_GAP_MS = 10_000

async function status(path: string): Promise<FileChange[] | null> {
  return invoke<FileChange[]>('git_status', { path }).catch(() => null)
}

/**
 * Git status of every workspace path (the active one kept fresh), and the active branch's PR.
 * `settled` changes when a chat in the active workspace ends a turn: Claude may have pushed or
 * opened the PR, so it is read again then.
 */
export function useGit(activePath: string | undefined, paths: string[], settled = 0) {
  const [changes, setChanges] = useState<Record<string, FileChange[] | null>>({})
  // Kept per worktree: a switch of workspace shows its branch and PR at once, never the last
  // workspace's for the length of a git or gh read.
  const [branches, setBranches] = useState<Record<string, BranchState | null>>({})
  const [prByPath, setPrByPath] = useState<Record<string, PullRequest | null>>({})
  // Bumped after a write (commit, push, merge…) to read everything again at once.
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  // Bumped after a file is staged or discarded: only the active worktree is read again.
  const [nudge, setNudge] = useState(0)
  const reread = useCallback(() => setNudge((n) => n + 1), [])
  /**
   * A file write (stage, discard…) shown at once as `local` has it; once `job` (git) is done or
   * refused, the worktree is read again to show what git says. Rejects with git's refusal.
   */
  const write = useCallback(
    async (path: string, local: (files: FileChange[]) => FileChange[], job: Promise<unknown>) => {
      setChanges((state) => {
        const files = state[path]
        return files === undefined || files === null ? state : { ...state, [path]: local(files) }
      })
      try {
        await job
      } finally {
        reread()
      }
    },
    [reread]
  )
  const key = paths.join('\n')
  /** The list and write the last full read was for. */
  const readAll = useRef('')

  useEffect(() => {
    const all = key === '' ? [] : key.split('\n')
    const read = async (targets: string[]) => {
      if (!document.hasFocus() && targets.length === 1) return
      // The branch is read beside the status, not after it.
      const branchRead =
        activePath !== undefined && targets.includes(activePath)
          ? invoke<BranchState>('git_branch', { path: activePath }).catch(() => null)
          : undefined
      const results = await Promise.all(targets.map(async (p) => [p, await status(p)] as const))
      // Unchanged, the state stays the same object: a poll alone never redraws the window.
      setChanges((state) => {
        const moved = results.filter(([p, c]) => JSON.stringify(state[p]) !== JSON.stringify(c))
        return moved.length === 0 ? state : { ...state, ...Object.fromEntries(moved) }
      })
      if (activePath !== undefined && branchRead !== undefined) {
        const next = await branchRead
        setBranches((state) =>
          JSON.stringify(state[activePath]) === JSON.stringify(next)
            ? state
            : { ...state, [activePath]: next }
        )
      }
    }
    // The active one at once; all of them only when the list or a write changed them, after
    // the window is up: a switch of workspace no longer starts two git runs per workspace.
    const everything = `${key}\0${tick}`
    let later: ReturnType<typeof setTimeout> | undefined
    // At launch the other worktrees wait for the window and its chat to settle.
    let wait = readAll.current === '' ? 2500 : 400
    if (activePath === undefined) wait = 0
    else void read([activePath])
    if (readAll.current !== everything) {
      later = setTimeout(() => {
        readAll.current = everything
        void read(all)
      }, wait)
    }
    const active =
      activePath === undefined ? undefined : setInterval(() => void read([activePath]), ACTIVE_MS)
    // Away from the window, nothing is read: coming back reads them all.
    const others = setInterval(() => document.hasFocus() && void read(all), OTHERS_MS)
    const onFocus = () => void read(all)
    window.addEventListener('focus', onFocus)
    return () => {
      clearTimeout(later)
      clearInterval(active)
      clearInterval(others)
      window.removeEventListener('focus', onFocus)
    }
  }, [activePath, key, tick, nudge])

  // The last PR seen per workspace: switching back shows it at once, then gh confirms it.
  const prs = useRef(new Map<string, PullRequest | null>())
  // PRs the app merged: a gh read that still says "open" (GitHub lags) does not undo it.
  const merged = useRef(new Set<string>())
  const aheadAt = useRef(0)
  const known = useCallback((next: PullRequest | null) => {
    if (next?.state !== 'Open' || !merged.current.has(next.url)) return next
    return { ...next, state: 'Merged' as const }
  }, [])
  /** One worktree's PR, kept for the panel and shown as soon as it is on screen. */
  const showPr = useCallback((path: string, next: PullRequest | null) => {
    prs.current.set(path, next)
    setPrByPath((state) =>
      path in state && JSON.stringify(state[path]) === JSON.stringify(next)
        ? state
        : { ...state, [path]: next }
    )
  }, [])

  useEffect(() => {
    if (activePath === undefined) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = 0
    let fast = 0
    // Reads can overlap (a focus during a poll): only the latest one's answer counts.
    let latest = 0
    const read = async () => {
      clearTimeout(timer)
      last = Date.now()
      const seq = ++latest
      let next = prs.current.get(activePath) ?? null
      let raw: PullRequest | null = next
      try {
        const answer = await invoke<string | null>('pr_view', { path: activePath })
        raw = answer === null ? null : toPullRequest(answer)
        next = known(raw)
      } catch {
        // gh didn't answer (offline, asleep): what showed stays, the next poll tries again.
      }
      if (!live || seq !== latest) return
      showPr(activePath, next)
      // Its cards in the chats and the report are as fresh as the panel.
      const ref = next === null ? null : prRef(next.url)
      if (ref !== null && next !== null) seedPr(ref, next)
      let wait = prRecheckMs(raw, raw !== null && merged.current.has(raw.url))
      fast = wait < 15_000 ? fast + 1 : 0
      if (fast > FAST_READS) wait = 60_000
      // Away from the window, gh rests: coming back reads it (`onFocus`).
      timer = setTimeout(() => document.hasFocus() && void read(), wait)
    }
    void read()
    // Back to the window: what happened on GitHub meanwhile (not again within 10s: ⌘Tab spam).
    const onFocus = () => {
      if (Date.now() - last > FOCUS_GAP_MS) void read()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [activePath, tick, settled, known, showPr])

  // The other worktrees' PRs, read ahead two at a time: after launch, then every few minutes
  // and on coming back to the window.
  useEffect(() => {
    const others = key.split('\n').filter((p) => p !== '' && p !== activePath)
    if (others.length === 0) return
    let live = true
    // Not again on every switch of workspace: at most once a minute.
    const ahead = async () => {
      if (!document.hasFocus() || Date.now() - aheadAt.current < AHEAD_MS / 5) return
      aheadAt.current = Date.now()
      const queue = [...others]
      const worker = async () => {
        for (let path = queue.shift(); path !== undefined && live; path = queue.shift()) {
          // gh's silence (offline) leaves what was known.
          const answer = await invoke<string | null>('pr_view', { path }).then(
            (raw) => ({ raw }),
            () => null
          )
          if (answer === null || !live) continue
          const next = known(answer.raw === null ? null : toPullRequest(answer.raw))
          showPr(path, next)
          const ref = next === null ? null : prRef(next.url)
          if (ref !== null && next !== null) seedPr(ref, next)
        }
      }
      await Promise.all([worker(), worker()])
    }
    const first = setTimeout(() => void ahead(), 3000)
    const every = setInterval(() => void ahead(), AHEAD_MS)
    const onFocus = () => void ahead()
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      clearTimeout(first)
      clearInterval(every)
      window.removeEventListener('focus', onFocus)
    }
  }, [activePath, key, known, showPr])

  // A PR merged in the app: the panel shows it merged at once, then reads it (and the branch)
  // again; gh takes a second to say so.
  useEffect(
    () =>
      onPrMerged((m) => {
        merged.current.add(m.url)
        for (const [path, known] of prs.current)
          if (known?.url === m.url) showPr(path, { ...known, state: 'Merged' })
        refresh()
      }),
    [refresh, showPr]
  )

  /** Whether a worktree's PR was last seen merged. */
  const mergedOf = useCallback((path: string) => prs.current.get(path)?.state === 'Merged', [])
  const branch = activePath === undefined ? null : (branches[activePath] ?? null)
  const pr = activePath === undefined ? null : (prByPath[activePath] ?? null)
  return { branch, changes, mergedOf, pr, refresh, write }
}
