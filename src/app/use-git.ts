import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'

import { onPrMerged, seedPr } from '../cards/pr-store'
import { type PullRequest, toPullRequest } from '../git/pr'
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
const PR_MS = 60_000
// While a check runs, its result is what the user waits for.
const PR_PENDING_MS = 15_000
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
  const [pr, setPr] = useState<PullRequest | null>(null)
  const [branch, setBranch] = useState<BranchState | null>(null)
  // Bumped after a write (commit, push, merge…) to read everything again at once.
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  const key = paths.join('\n')
  /** The list and write the last full read was for. */
  const readAll = useRef('')

  useEffect(() => {
    const all = key === '' ? [] : key.split('\n')
    const read = async (targets: string[]) => {
      if (!document.hasFocus() && targets.length === 1) return
      const results = await Promise.all(targets.map(async (p) => [p, await status(p)] as const))
      // Unchanged, the state stays the same object: a poll alone never redraws the window.
      setChanges((state) => {
        const moved = results.filter(([p, c]) => JSON.stringify(state[p]) !== JSON.stringify(c))
        return moved.length === 0 ? state : { ...state, ...Object.fromEntries(moved) }
      })
      if (activePath !== undefined && targets.includes(activePath)) {
        setBranch(await invoke<BranchState>('git_branch', { path: activePath }).catch(() => null))
      }
    }
    // The active one at once; all of them only when the list or a write changed them, after
    // the window is up: a switch of workspace no longer starts two git runs per workspace.
    const everything = `${key}\0${tick}`
    let later: ReturnType<typeof setTimeout> | undefined
    if (activePath !== undefined) void read([activePath])
    if (readAll.current !== everything) {
      later = setTimeout(
        () => {
          readAll.current = everything
          void read(all)
        },
        activePath === undefined ? 0 : 400
      )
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
  }, [activePath, key, tick])

  // The last PR seen per workspace: switching back shows it at once, then gh confirms it.
  const prs = useRef(new Map<string, PullRequest | null>())
  useEffect(() => {
    setPr(activePath === undefined ? null : (prs.current.get(activePath) ?? null))
  }, [activePath])

  useEffect(() => {
    if (activePath === undefined) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = 0
    // Reads can overlap (a focus during a poll): only the latest one's answer counts.
    let latest = 0
    const read = async () => {
      clearTimeout(timer)
      last = Date.now()
      const seq = ++latest
      let next = prs.current.get(activePath) ?? null
      try {
        const raw = await invoke<string | null>('pr_view', { path: activePath })
        next = raw === null ? null : toPullRequest(raw)
      } catch {
        // gh didn't answer (offline, asleep): what showed stays, the next poll tries again.
      }
      if (!live || seq !== latest) return
      prs.current.set(activePath, next)
      setPr(next)
      // Its cards in the chats and the report are as fresh as the panel.
      const ref = next === null ? null : prRef(next.url)
      if (ref !== null && next !== null) seedPr(ref, next)
      const pending = next?.checks.some((c) => c.state === 'pending') === true
      // Away from the window, gh rests: coming back reads it (`onFocus`).
      timer = setTimeout(() => document.hasFocus() && void read(), pending ? PR_PENDING_MS : PR_MS)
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
  }, [activePath, tick, settled])

  // A PR merged in the app: the panel reads its PR (and the branch) again.
  useEffect(() => onPrMerged(() => refresh()), [refresh])

  /** Whether a worktree's PR was last seen merged. */
  const mergedOf = useCallback((path: string) => prs.current.get(path)?.state === 'Merged', [])
  return { branch, changes, mergedOf, pr, refresh }
}
