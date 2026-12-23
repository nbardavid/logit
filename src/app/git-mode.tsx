import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState } from 'react'

import { Swap } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { FileChange } from './use-git'

import { type DiffLine, parseUnifiedDiff } from '../git/diff'
import { countClass, FileList, FileMeta, listOrder } from './file-list'
import { stepThrough } from './navigation'

interface Props {
  path: string
  changes: FileChange[]
  file: FileChange | undefined
  onSelect: (file: FileChange) => void
}

const SIGN = { add: '+', ctx: '', del: '−', hunk: '' } as const
/** The row's tint, and the colour of its sign and code. */
const LINE = {
  add: { row: 'bg-good-wash', text: 'text-good-ink' },
  ctx: { row: '', text: '' },
  del: { row: 'bg-critical-wash', text: 'text-critical-ink' },
  hunk: { row: 'bg-chrome text-faint mt-2 first:mt-0', text: '' },
} as const
/** Both columns' bars, their text on the axis of the files' names (8px in, then the row's 8). */
const bar = 'flex h-bar flex-none items-center gap-2 border-b px-4'
const lineNo = 'text-faint pr-2 text-right tabular-nums'

/**
 * Diffs already read, by worktree, file and counts: walking the list shows each one at once
 * (then git confirms it), and the files beside the selection are read ahead.
 */
const diffs = new Map<string, DiffLine[]>()
const DIFFS_KEPT = 200
const diffKey = (path: string, f: FileChange) =>
  `${path}|${f.path}|${f.untracked}|${f.add}|${f.del}`

async function readDiff(path: string, f: FileChange): Promise<DiffLine[]> {
  const raw = await invoke<string>('git_diff', { file: f.path, path, untracked: f.untracked })
  const lines = parseUnifiedDiff(raw)
  const key = diffKey(path, f)
  diffs.delete(key)
  diffs.set(key, lines)
  // The oldest go first once there are too many.
  for (const old of diffs.keys()) {
    if (diffs.size <= DIFFS_KEPT) break
    diffs.delete(old)
  }
  return lines
}

export function GitMode({ changes, file, onSelect, path }: Props) {
  const order = listOrder(changes)
  const shown = file ?? order[0]
  const key = shown === undefined ? null : diffKey(path, shown)
  // The last diff git gave, and which file it is for.
  const [read, setRead] = useState<{ key: string; lines: DiffLine[] } | null>(null)
  const cached = key === null ? undefined : diffs.get(key)
  const lines = key === null ? [] : (cached ?? read?.lines ?? [])
  // Not read yet: the previous file's diff stays, dimmed, until this one's arrives.
  const stale = key !== null && cached === undefined && read?.key !== key
  const list = useRef<HTMLDivElement>(null)

  // ↑/↓ (or k/j) walk the files, wherever the focus is but in a field.
  const walk = useRef({ onSelect, order, shown })
  walk.current = { onSelect, order, shown }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const field = e.target instanceof HTMLElement && e.target.closest('input, textarea') !== null
      if (e.defaultPrevented || field || e.metaKey || e.ctrlKey || e.altKey) return
      const step = { ArrowDown: 1, ArrowUp: -1, j: 1, k: -1 }[e.key] as 1 | -1 | undefined
      if (step === undefined) return
      e.preventDefault()
      const w = walk.current
      const paths = w.order.map((f) => f.path)
      const next = w.order[paths.indexOf(stepThrough(paths, w.shown?.path, step) ?? '')]
      if (next) w.onSelect(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }, [shown?.path])

  // Read on every change of file, even one shown from the cache: git has the last word.
  const target = useRef(shown)
  target.current = shown
  useEffect(() => {
    const f = target.current
    if (key === null || f === undefined) return
    let live = true
    void readDiff(path, f)
      .then((next) => live && setRead({ key, lines: next }))
      .catch(() => {})
    // The files just above and below, so the next ↑/↓ draws at once.
    const at = walk.current.order.findIndex((o) => o.path === f.path)
    for (const near of [walk.current.order[at - 1], walk.current.order[at + 1]]) {
      if (near !== undefined && !diffs.has(diffKey(path, near))) {
        void readDiff(path, near).catch(() => {})
      }
    }
    return () => {
      live = false
    }
  }, [path, key])

  return (
    <div className="glass nav-in flex min-h-0 min-w-0 flex-1">
      <div className="bg-well flex w-[340px] flex-none flex-col border-r">
        <div className={bar}>
          <span className="flex min-w-0 flex-1 items-center gap-1 font-medium">
            Changes <span className={countClass}>{changes.length}</span>
          </span>
        </div>
        <div ref={list} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pt-2 pb-3">
          <FileList changes={changes} selected={shown?.path} onOpen={onSelect} />
        </div>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className={bar}>
          {shown ? (
            <>
              {/* The file the diff shows: its folder faint, its name in ink, as in the list. */}
              <Swap on={shown.path} className="min-w-0 flex-1 truncate">
                {shown.path.includes('/') && (
                  <span className="text-faint">
                    {shown.path.slice(0, shown.path.lastIndexOf('/') + 1)}
                  </span>
                )}
                <span className="font-medium">{shown.path.split('/').pop()}</span>
              </Swap>
              <FileMeta file={shown} />
            </>
          ) : (
            <span className="text-faint swap-in">No changes</span>
          )}
        </div>
        <div
          className={cn(
            'min-h-0 flex-1 overflow-auto font-mono text-mono transition-opacity duration-120 ease-out select-text',
            stale && 'opacity-40'
          )}
        >
          {lines.map((line, i) => (
            // oxlint-disable-next-line react/no-array-index-key -- diff lines are positional
            <div
              key={i}
              className={cn(
                'grid grid-cols-[48px_48px_20px_1fr] whitespace-pre',
                LINE[line.kind].row
              )}
            >
              <span className={lineNo}>{line.a}</span>
              <span className={lineNo}>{line.b}</span>
              <span className={cn('text-faint text-center', LINE[line.kind].text)}>
                {SIGN[line.kind]}
              </span>
              <span className={LINE[line.kind].text}>{line.text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
