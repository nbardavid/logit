// Each workspace's latest report, read from the host when the workspace comes on screen and
// whenever one of its chats writes a new one, and the list of every workspace's latest (for
// the sidebar's stops and for arriving at a workspace not read yet). No polling. What the user has read is
// kept in localStorage (report-seen.ts), so a restart knows what is new.
import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { Report } from '../model/report'

import { isSeen, loadSeen, markSeen, saveSeen, type Seen, storage } from './report-seen'

export interface ReportEntry {
  /** null: the workspace has none. */
  report: Report | null
  /** Being read again; the last one read stays on screen meanwhile. */
  loading: boolean
  /** Why the last read failed, or null. */
  error: string | null
  /** Written after the newest report the user read there. */
  unread: boolean
}

type Stored = Omit<ReportEntry, 'unread'>

const FIRST: Stored = { error: null, loading: true, report: null }

/** Whether a page's screens came without their images (the phone's list leaves them out): it waits. */
export const lacksImages = (node: unknown): boolean => {
  if (Array.isArray(node)) return node.some(lacksImages)
  if (typeof node !== 'object' || node === null) return false
  const { kind, steps } = node as { kind?: unknown; steps?: unknown }
  if (kind === 'screens' && Array.isArray(steps))
    return !steps.some(
      (s: { after?: string; before?: string }) => s.after !== undefined || s.before !== undefined
    )
  return Object.values(node).some(lacksImages)
}

/** The page read again: the same object while nobody wrote it since, so nothing is drawn again. */
export const samePage = (was: Report | null | undefined, now: Report | null) =>
  was && now && was.at === now.at && !lacksImages(was.sections) ? was : now

/** The entry once a read answered: what it read, with no error and no loading. */
export const settle = (report: Report | null): Stored => ({ error: null, loading: false, report })

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Every workspace's latest report, as `report_list` answers (the phone's, without images). */
export interface ReportList {
  /** null until the first answer. */
  reports: Report[] | null
  error: string | null
}

/** `open`: the page is worth reading whole now (the phone waits until its panel is open). */
export function useReports(workspaceId: string | undefined, open = true) {
  const [entries, setEntries] = useState<Record<string, Stored>>({})
  // The newest read per workspace: an older one answering late is dropped.
  const reads = useRef(new Map<string, number>())
  const [seen, setSeen] = useState<Seen>(() => loadSeen(Date.now(), storage()))
  // Kept at once, the first floor included.
  useEffect(() => saveSeen(seen, storage()), [seen])
  // The workspace whose Report tab is on screen right now, if any (set by `watch` each render).
  const [watched, setWatched] = useState<string | null>(null)
  const [list, setList] = useState<ReportList>({ error: null, reports: null })
  const listReads = useRef(0)
  /** The list as last read, for a page's own read to be compared with. */
  const lists = useRef<Report[] | null>(null)

  const read = useCallback((wsId: string) => {
    const n = (reads.current.get(wsId) ?? 0) + 1
    reads.current.set(wsId, n)
    // A page already there stays as it is while it is read again.
    setEntries((s) =>
      (s[wsId]?.report ?? null) !== null
        ? s
        : { ...s, [wsId]: { ...(s[wsId] ?? FIRST), loading: true } }
    )
    invoke<Report | null>('report_get', { workspace: wsId }).then(
      (report) => {
        if (reads.current.get(wsId) !== n) return
        setEntries((s) => {
          const old = s[wsId]
          const listed = lists.current?.find((r) => r.workspaceId === wsId)
          const page = samePage(old?.report ?? listed, report)
          const same =
            old !== undefined && !old.loading && old.error === null && old.report === page
          return same ? s : { ...s, [wsId]: settle(page) }
        })
      },
      (error: unknown) => {
        if (reads.current.get(wsId) !== n) return
        setEntries((s) => ({
          ...s,
          [wsId]: { ...(s[wsId] ?? FIRST), error: message(error), loading: false },
        }))
      }
    )
  }, [])

  const readList = useCallback(() => {
    const n = ++listReads.current
    invoke<Report[]>('report_list').then(
      (reports) => {
        if (listReads.current !== n) return
        lists.current = reports
        setList({ error: null, reports })
      },
      (error: unknown) => {
        if (listReads.current === n) setList((l) => ({ ...l, error: message(error) }))
      }
    )
  }, [])

  useEffect(readList, [readList])

  // On screen: read again (it may have changed while away, or while the window was closed).
  useEffect(() => {
    if (open && workspaceId !== undefined) read(workspaceId)
  }, [open, workspaceId, read])

  /** The freshest report known for a workspace: its own read once answered, else the list's. */
  const reportOf = (wsId: string): Report | null => {
    const own = entries[wsId]
    if (own !== undefined && (own.report !== null || !own.loading)) return own.report
    return list.reports?.find((r) => r.workspaceId === wsId) ?? null
  }
  const unreadOf = (wsId: string, report: Report | null) =>
    report !== null && !isSeen(seen, wsId, report.at)
  const entryOf = (wsId: string): ReportEntry | undefined => {
    const own = entries[wsId]
    // Not read yet: the list's copy draws the page at once (its text; the screens follow).
    if (own === undefined || (own.report === null && own.loading)) {
      const listed = list.reports?.find((r) => r.workspaceId === wsId)
      if (listed !== undefined && !lacksImages(listed.sections))
        return { ...FIRST, report: listed, unread: unreadOf(wsId, listed) }
    }
    return own === undefined ? undefined : { ...own, unread: unreadOf(wsId, own.report) }
  }

  const see = useCallback((wsId: string, at: number) => {
    setSeen((s) => markSeen(s, wsId, at))
  }, [])

  // The Report tab on screen: what it shows is read, before it paints (no cue flashes).
  const watchedAt = watched === null ? null : (entries[watched]?.report?.at ?? null)
  useLayoutEffect(() => {
    if (watched !== null && watchedAt !== null) see(watched, watchedAt)
  }, [watched, watchedAt, see])

  const entry = workspaceId === undefined ? undefined : entryOf(workspaceId)
  const arriving = workspaceId === undefined ? null : reportOf(workspaceId)
  return {
    /** A chat of a workspace just wrote a report. */
    arrived: useCallback(
      (chat: { record: { workspaceId: string } }) => {
        if (open) read(chat.record.workspaceId)
        readList()
      },
      [open, read, readList]
    ),
    entry,
    entryOf,
    /** Whether the workspace on screen has a Report tab (a report, or a read that failed);
     * while its own read runs, the list says, so it draws at once. */
    has:
      entry === undefined ? !open && arriving !== null : arriving !== null || entry.error !== null,
    list: { ...list, retry: readList },
    /** Reads a workspace's report unless it is read already or being read. */
    load: (wsId: string) => {
      if (entries[wsId] === undefined) read(wsId)
    },
    reportOf,
    retry: () => {
      if (workspaceId !== undefined) read(workspaceId)
    },
    retryOf: read,
    /** Whether the workspace on screen shows its Report tab right now. */
    watch: (on: boolean) => {
      const next = on && workspaceId !== undefined ? workspaceId : null
      // Same component, so React allows it mid-render: it renders again before committing.
      if (next !== watched) setWatched(next)
    },
  }
}

export type Reports = ReturnType<typeof useReports>
