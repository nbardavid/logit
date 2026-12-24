import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  ArrowUpIcon,
  ArrowUpRightIcon,
  CheckIcon,
  FolderXIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestIcon,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Pressable } from '@/components/ui/pressable'
import { SectionLabel } from '@/components/ui/section-label'
import { TextLink } from '@/components/ui/text-link'
import { usePill } from '@/lib/motion'
import { Fold, Morph, Swap } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { BesideView } from './beside'
import type { PanelView, Surface } from './browser-tabs'
import type { BranchState, FileChange } from './use-git'

import { announceMerged, MERGED_MS } from '../cards/pr-store'
import {
  type Check,
  confirmWords,
  type HeadAsk,
  mergeGate,
  type PrHeadline,
  prHeadline,
  type PullRequest,
  uncommittedRefusal,
} from '../git/pr'
import { REPORT_STATE, type ReportState } from '../model/report'
import { NoPage } from './browser-view'
import { EnterScope, In } from './enter'
import { Empty, type FileActions, FileList } from './file-list'
import { ReportDot } from './report-view'
import { Dot } from './status-dot'
import { AddSurface, OpenSurface, type SurfaceCues, SurfaceTab } from './surface-tabs'
import { TabSlot, useDrawnTabs } from './tab-bar'

export interface GitPanelProps {
  /** Pixels once dragged, or a CSS width that follows the window. */
  width: number | string
  path: string | undefined
  changes: FileChange[] | null | undefined
  pr: PullRequest | null
  branch: BranchState | null
  /** The branch the workspace was made on: shown until git answers. */
  wsBranch: string
  /** Bumped by ⌘P's Merge: the head asks its inline question, as its own button would. */
  mergeAsk?: number
  /**
   * What "clean up" does once the PR is merged: delete the worktree. `force` only after git
   * refused (uncommitted changes) and the user said "Delete anyway".
   */
  cleanup: { label: string; run: (force: boolean) => Promise<void> } | null
  onOpenFile: (file: FileChange) => void
  /** Something changed on disk or on GitHub: read it all again. */
  onChanged: () => void
  /** A file write shown at once, then read back from git (nothing changed on GitHub). */
  onWrite: (
    path: string,
    local: (files: FileChange[]) => FileChange[],
    job: Promise<unknown>
  ) => Promise<void>
  /** What failed ("Couldn't push"), and why. */
  onError: (title: string, error: unknown) => void
  /** A chat of this workspace is working or waiting: its questions say so. */
  claude: 'working' | 'waiting' | null
  /** No PR yet: hand "open one" to this workspace's chat (the app itself never creates one). */
  onAskPr: () => void
  setup: ReactNode
  /** The workspace's artifacts: how many, and whether one waits unread (the tab's dot). */
  artifacts: { count: number; unread: boolean }
  /** What the panel shows: `servers` is the dock alone, null no surface open (the "Open a
   * surface" list). */
  view: BesideView | null
  /** A surface that has something for the user, and could not come forward. */
  waits: Surface | null
  onView: (view: PanelView) => void
  /** An address typed in the Browser with no page: open it. */
  onVisit: (url: string) => void
  /** The surfaces open as tabs, the one on screen, and how to open or close one. */
  surfaces: {
    tabs: Surface[]
    active: Surface | null
    show: (surface: Surface) => void
    close: (surface: Surface) => void
  }
  /** The body while a page is the view: its address bar and the page. */
  browser: ReactNode
  /**
   * The Report tab, when the workspace has a report: its state (for the cue of a new one
   * not seen yet) and its body.
   */
  report: {
    state: ReportState | null
    unread: boolean
    body: ReactNode
  } | null
}

/** The working status loader, centred in a 14px icon's box. */
export const spinner = (
  <span className="grid size-3.5 flex-none place-items-center">
    <Dot tone="working" />
  </span>
)

/** The PR's status as a dot, coloured by what it says; a loader while GitHub decides. */
const HEAD_DOT = {
  alert: 'bg-critical',
  closed: 'bg-neutral',
  draft: 'bg-neutral',
  merged: 'bg-merge',
  ready: 'bg-good',
} as const

function HeadDot({ icon }: { icon: PrHeadline['icon'] }) {
  if (icon === 'spinner') return <Dot tone="working" />
  return <span className={cn('size-1.5 flex-none rounded-full', HEAD_DOT[icon])} />
}

/** Inline confirmations swap in place: a fade, no movement. */
const swap = 'animate-in fade-in duration-120 ease-out'

/**
 * The PR, at the top of the Git view: an eyebrow with its status dot, number and headline,
 * its title, its numbers, then its buttons (its one action, Push, Open on GitHub). Without a
 * PR, the branch and Push / Ask for PR.
 */
function Head({
  askSeen,
  branch,
  changes,
  claude,
  cleanup,
  mergeAsk = 0,
  onAskPr,
  onChanged,
  onError,
  path,
  pr,
  wsBranch,
}: Pick<
  GitPanelProps,
  | 'branch'
  | 'changes'
  | 'claude'
  | 'cleanup'
  | 'onAskPr'
  | 'onChanged'
  | 'onError'
  | 'path'
  | 'pr'
  | 'wsBranch'
  | 'mergeAsk'
> & {
  /** The last ⌘P Merge already asked: the head mounts again with each visit to the Git view,
   * and must not ask twice. */
  askSeen: { current: number }
}) {
  const [asking, setAsking] = useState(false)
  // git refused to delete the worktree (uncommitted changes): the question is now "anyway".
  const [refused, setRefused] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [merged, setMerged] = useState(false)
  const yes = useRef<HTMLButtonElement>(null)
  const no = useRef<HTMLButtonElement>(null)
  // Once a question was asked, the buttons fade back in when it goes; not on first show.
  const asked = useRef(false)
  if (asking) asked.current = true
  const headline = pr ? prHeadline(pr) : null
  // The word inks red only when the merge is truly blocked (conflicts, a required review, out
  // of date): any other state is a dot and a plain word.
  const banded =
    headline !== null &&
    headline.tone === 'blocked' &&
    headline.action === null &&
    pr?.state !== 'Closed'
  const action =
    headline?.action === 'cleanup' && cleanup === null ? null : (headline?.action ?? null)

  const run = async (what: string, failed: string, job: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await job()
      onChanged()
      setAsking(false)
    } catch (error) {
      // The sidebar's flow: a refusal over uncommitted changes asks "Delete anyway" in place.
      if (what === 'cleanup' && !refused && uncommittedRefusal(String(error))) setRefused(true)
      else {
        onError(failed, error)
        setAsking(false)
      }
    } finally {
      setBusy(null)
      setMerged(false)
    }
  }

  const ahead = branch?.ahead ?? 0
  // Until git answers, the branch the workspace was made on; a real detached HEAD says so.
  const branchName = branch === null ? wsBranch : (branch.branch ?? 'detached HEAD')
  const unpublished = branch !== null && branch.branch !== null && !branch.upstream
  const gate = pr ? mergeGate(pr, ahead) : null
  /** Why Merge cannot be pressed yet. */
  const blocked = action === 'merge' ? (gate?.blocked ?? null) : null
  const failing = action === 'merge' && gate?.failing === true
  const cautious = failing || action === 'cleanup'
  // The question takes the focus: Enter says Yes, Esc says No. A risky one (failing checks,
  // deleting the workspace) focuses No: Enter alone never does it.
  useEffect(() => {
    if (asking) (cautious ? no : yes).current?.focus()
  }, [asking, cautious, refused])
  useEffect(() => {
    if (!asking) setRefused(false)
  }, [asking])
  useEffect(() => {
    if (mergeAsk <= askSeen.current) return
    askSeen.current = mergeAsk
    if (action === 'merge' && blocked === null) setAsking(true)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a new ask, never the PR's state
  }, [mergeAsk])
  let ask: HeadAsk = { action: 'cleanup', uncommitted: changes?.length ?? 0 }
  if (refused) ask = { action: 'cleanup-anyway' }
  if (action === 'merge') ask = { action, base: pr?.base ?? '', failing, number: pr?.number ?? 0 }
  const words = confirmWords(ask, claude)
  let variant: 'default' | 'destructive' | 'merge' | 'secondary' = 'secondary'
  if (action === 'merge' && blocked === null) variant = 'merge'
  else if (asking) variant = 'default'
  if (asking && cautious && !merged) variant = 'destructive'
  let label = cleanup?.label ?? 'Clean up'
  if (action === 'merge') label = blocked ?? 'Merge'
  if (asking && action !== 'merge') label = refused ? 'Delete anyway' : 'Clean up'
  if (asking && busy !== null) label = action === 'merge' ? 'Merging…' : 'Working…'
  // The merge mark goes as it asks: the label's width slides with it.
  const marked = action === 'merge' && blocked === null && busy === null && !asking && !merged
  const confirm = () =>
    void run(
      action ?? '',
      action === 'merge'
        ? `Couldn't merge #${pr?.number ?? ''}`
        : `Couldn't ${(cleanup?.label ?? 'clean up').toLowerCase()}`,
      async () => {
        if (action !== 'merge') return cleanup?.run(refused)
        await invoke('pr_merge', { path })
        // The key comes back up and says so before what follows takes its place.
        setMerged(true)
        await new Promise((done) => setTimeout(done, MERGED_MS))
        announceMerged({ cwd: path ?? '', number: pr?.number ?? 0, url: pr?.url ?? '' })
      }
    )
  // Below 380px of panel (24vw at 1440 included), the arrow and the count say it: the PR's
  // status gets the room to read in full.
  let pushText: ReactNode = `Push ${ahead} ${ahead === 1 ? 'commit' : 'commits'}`
  if (unpublished) pushText = 'Publish'
  if (busy === 'push') pushText = 'Pushing…'
  // Once merged, the branch is GitHub's past: pushing to it would only reopen questions.
  const push = path !== undefined &&
    branch?.remote === true &&
    (ahead > 0 || unpublished) &&
    pr?.state !== 'Merged' && (
      <Button
        type="button"
        variant={action === 'merge' && blocked === null ? 'outline' : 'default'}
        aria-label={unpublished ? 'Publish the branch' : `Push ${ahead}`}
        disabled={busy !== null}
        onClick={() =>
          void run(
            'push',
            unpublished ? "Couldn't publish the branch" : "Couldn't push",
            async () => invoke('git_push', { path })
          )
        }
      >
        <ArrowUpIcon />
        <Swap on={pushText}>{pushText}</Swap>
      </Button>
    )

  // A branch with work on it (published, or commits to push) and no PR: Claude opens it.
  const askPr = !pr &&
    path !== undefined &&
    branch?.remote === true &&
    branch.branch !== null &&
    (branch.upstream || ahead > 0) && (
      <Button
        type="button"
        variant="outline"
        aria-label="Ask Claude to open a PR"
        data-tip="Ask Claude to open a PR"
        data-tip-align="end"
        onClick={onAskPr}
      >
        <GitPullRequestIcon />
        Ask for PR
      </Button>
    )

  const cancel = () => {
    setAsking(false)
    // Back on the button that asked, not lost on the page.
    requestAnimationFrame(() => yes.current?.focus())
  }

  // Only a merge truly blocked inks the status word red; anything else is the dot alone.
  const ink = banded ? 'text-critical-ink' : undefined
  const hasButtons = push !== false || askPr !== false || pr !== null
  return (
    <section className="flex flex-none flex-col px-5 pt-5 pb-2" aria-label="Pull request">
      {/* The eyebrow: the PR's status as a dot and a word, its number a link; without a PR, the
          branch and its ↑/↓ counts. */}
      <In
        key={pr ? `eyebrow-${pr.number}` : 'branch'}
        enter={swap}
        className="text-faint flex h-5 min-w-0 items-center gap-2 text-xs"
      >
        {pr && headline && (
          <>
            <span className="grid size-2.75 flex-none place-items-center">
              <HeadDot icon={headline.icon} />
            </span>
            <TextLink
              quiet
              className="flex-none tabular-nums"
              aria-label={`Open #${pr.number} on GitHub`}
              onClick={() => void openUrl(pr.url)}
            >
              #{pr.number}
            </TextLink>
            <span aria-hidden="true">·</span>
            {/* Below 340px of panel, one word ("Failing"); the tip says it whole. */}
            <span className={cn('min-w-0 truncate', ink)} title={headline.label}>
              <span className="@max-[340px]:hidden">{headline.label}</span>
              <span className="hidden @max-[340px]:inline">{headline.short}</span>
            </span>
          </>
        )}
        {!pr && (
          <>
            <GitBranchIcon className="size-3.5 flex-none" />
            <span className="truncate font-mono">{branchName}</span>
            {/* The Push button says it already. */}
            {ahead > 0 && push === false && <span className="flex-none font-mono">↑{ahead}</span>}
            {(branch?.behind ?? 0) > 0 && (
              <span className="flex-none font-mono">↓{branch?.behind}</span>
            )}
          </>
        )}
      </In>
      {pr && (
        <In
          key={`title-${pr.number}`}
          enter="animate-in fade-in slide-in-from-bottom-[4px] duration-200 ease-out"
        >
          <h2 className="text-foreground mt-1 text-title font-semibold text-balance select-text">
            {pr.title}
          </h2>
          <div className="text-faint mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1 text-xs">
            <span className="tabular-nums">
              <span className="text-good">+{pr.additions}</span>{' '}
              <span className="text-critical">−{pr.deletions}</span>
            </span>
            <span>
              · {pr.changedFiles} {pr.changedFiles === 1 ? 'file' : 'files'} ·
            </span>
            <span className="min-w-0 truncate font-mono" title={`${pr.head} → ${pr.base}`}>
              {pr.head} → {pr.base}
            </span>
          </div>
        </In>
      )}
      {/* What to know first, over the button that asks: it opens its own room. */}
      <Fold>
        {pr && asking && path !== undefined && (
          <div
            className={cn(
              'mt-3.5 text-sm',
              words.warn ? 'text-critical-ink' : 'text-muted-foreground'
            )}
            title={words.title}
          >
            {words.long}
          </div>
        )}
      </Fold>
      {hasButtons && (
        <span
          className={cn(
            'flex flex-wrap items-center gap-2 transition-[margin] duration-200 ease-glide',
            asking ? 'mt-2' : 'mt-3.5'
          )}
          role={asking ? 'group' : undefined}
          aria-label={asking ? words.title : undefined}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !asking || busy !== null) return
            // Esc says No, and goes no further (it would stop a working chat).
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }}
        >
          {/* One button from Merge to Clean up: it asks, works and says it is done in place.
              Blocked only by unpushed commits, Merge says nothing Push doesn't: it waits. */}
          {pr && action !== null && path !== undefined && (blocked === null || push === false) && (
            // A disabled button gets no hover of its own: the tip says why on its wrapper.
            <span
              className="flex"
              data-tip={
                blocked === null
                  ? undefined
                  : 'Push the commits first: the merge takes GitHub’s branch'
              }
            >
              <Button
                ref={yes}
                type="button"
                variant={variant}
                title={asking ? words.title : undefined}
                className={cn(
                  // Unavailable reads as a quiet grey button naming why, never a faded green.
                  'disabled:opacity-100',
                  blocked !== null && 'text-muted-foreground'
                )}
                disabled={(busy !== null && !merged) || blocked !== null}
                aria-disabled={merged || undefined}
                onClick={(e) => {
                  if (merged) return
                  if (!asking) setAsking(true)
                  // The second half of a double-click is not a yes.
                  else if (e.detail < 2) confirm()
                }}
              >
                <Morph on={`${merged ? 'Merged' : label} ${marked ? 'mark' : ''}`}>
                  {merged && <CheckIcon className="draw" />}
                  {marked && <GitMergeIcon />}
                  {merged ? 'Merged' : label}
                </Morph>
              </Button>
            </span>
          )}
          {asking ? (
            busy === null && (
              <Button
                key="no"
                ref={no}
                type="button"
                variant="outline"
                className={swap}
                onClick={cancel}
              >
                No
              </Button>
            )
          ) : (
            <>
              {push}
              {askPr}
              {pr && (
                <Button
                  key="github"
                  type="button"
                  variant="outline"
                  className={cn(asked.current && swap)}
                  aria-label={`Open #${pr.number} on GitHub`}
                  onClick={() => void openUrl(pr.url)}
                >
                  GitHub
                  <ArrowUpRightIcon />
                </Button>
              )}
            </>
          )}
        </span>
      )}
    </section>
  )
}

const CHECK_WORD = {
  failing: 'failed',
  passing: 'passed',
  pending: 'running',
  skipped: 'skipped',
} as const

/** A check's mark: a 6px dot in its status colour; a loader while it runs. */
function CheckDot({ state }: { state: Check['state'] }) {
  if (state === 'pending') return spinner
  const tone = { failing: 'bg-critical', passing: 'bg-good', skipped: 'bg-neutral' }[state]
  return (
    <span className="grid size-3.5 flex-none place-items-center">
      <span className={cn('size-1.5 rounded-full', tone)} />
    </span>
  )
}

/** The PR's checks (a click opens its run), then its description. */
function Checks({ pr }: { pr: PullRequest }) {
  return (
    <>
      <section className="flex flex-col" aria-label="Checks">
        <SectionLabel count={pr.checks.length}>Checks</SectionLabel>
        {pr.checks.length === 0 && (
          <div className="text-faint px-2 py-1.5 text-sm">No checks on this pull request</div>
        )}
        {pr.checks.map((check) => (
          <Pressable
            look="row"
            key={check.name}
            className="group/check"
            aria-label={`${check.name}, ${CHECK_WORD[check.state]}: open on GitHub`}
            onClick={() => void openUrl(check.url)}
          >
            <Swap on={check.state} className="flex flex-none">
              <CheckDot state={check.state} />
            </Swap>
            <span className="min-w-0 flex-1 truncate">{check.name}</span>
            <span className="text-faint grid flex-none text-xs">
              <span className="col-start-1 row-start-1 transition-opacity duration-120 ease-out group-hover/check:opacity-0 group-focus-visible/check:opacity-0">
                <Swap on={check.state}>{CHECK_WORD[check.state]}</Swap>
              </span>
              <ArrowUpRightIcon className="col-start-1 row-start-1 size-3 self-center justify-self-end opacity-0 transition-opacity duration-120 ease-out group-hover/check:opacity-100 group-focus-visible/check:opacity-100" />
            </span>
          </Pressable>
        ))}
      </section>
      {pr.body !== '' && (
        <section className="flex flex-col" aria-label="Description">
          <SectionLabel>Description</SectionLabel>
          <div className="text-muted-foreground max-h-[260px] overflow-auto px-2 py-1 text-sm leading-5 whitespace-pre-wrap select-text">
            {pr.body}
          </div>
        </section>
      )}
    </>
  )
}

export function GitPanel(props: GitPanelProps) {
  const { changes, onOpenFile, path, pr, setup, surfaces, width } = props
  const strip = useRef<HTMLDivElement>(null)
  usePill(strip, surfaces.active)
  // Another workspace's surfaces are other tabs: they are there, they don't slide in.
  const surfaceId = (surface: Surface) => `${path ?? ''} ${surface}`
  const surfaceTabs = surfaces.tabs.map((surface) => ({ id: surfaceId(surface), surface }))
  const tabs = useDrawnTabs(
    surfaceTabs,
    surfaceTabs,
    surfaces.active === null ? undefined : surfaceId(surfaces.active)
  )
  const shown = props.view
  const { report } = props
  // A page at work moves often: only a stop the user has not read marks the tab.
  const reportCue = report !== null &&
    report.unread &&
    shown !== 'report' &&
    report.state !== null &&
    report.state !== 'working' && (
      <span className="animate-in fade-in grid size-2.75 place-items-center duration-160 ease-out">
        <ReportDot
          state={report.state}
          label={`The page says: ${REPORT_STATE[report.state].word}`}
        />
      </span>
    )
  const pageCue = props.artifacts.unread && surfaces.active !== 'browser' && (
    <span className="swap-in flex">
      <Dot tone="done" label="New" />
    </span>
  )
  const cues: SurfaceCues = {
    count: { browser: props.artifacts.count, git: changes?.length ?? 0 },
    cue: {
      browser: pageCue,
      report: reportCue,
      ...(props.waits !== null && {
        [props.waits]: (
          <span className="swap-in flex">
            <Dot tone="done" label="Ready to look at" />
          </span>
        ),
      }),
    },
    disabled: new Set(report === null ? ['report'] : []),
  }
  const askSeen = useRef(0)

  // Shown at once; git's answer (or its refusal) is read back right after.
  const write = (
    failed: string,
    command: string,
    args: Record<string, unknown>,
    local: (files: FileChange[]) => FileChange[]
  ) => {
    if (path === undefined) return
    props.onWrite(path, local, invoke(command, { path, ...args })).catch((error: unknown) => {
      props.onError(failed, error)
    })
  }
  const touched = (files: string[] | 'all') => (f: FileChange) =>
    files === 'all' || files.includes(f.path)
  const actions: FileActions = {
    discard: (file) =>
      write(
        `Couldn't discard ${file.path.split('/').pop() ?? file.path}`,
        'git_discard',
        { file: file.path, untracked: file.untracked },
        (all) => all.filter((f) => f.path !== file.path)
      ),
    stage: (files) =>
      write(
        "Couldn't stage",
        'git_stage',
        { all: files === 'all', files: files === 'all' ? [] : files },
        (all) => all.map((f) => (touched(files)(f) ? { ...f, staged: true, unstaged: false } : f))
      ),
    unstage: (files) =>
      write(
        "Couldn't unstage",
        'git_unstage',
        { all: files === 'all', files: files === 'all' ? [] : files },
        (all) => all.map((f) => (touched(files)(f) ? { ...f, staged: false, unstaged: true } : f))
      ),
  }

  return (
    // The right panel's sheet: white, inset from the ground like the chat's.
    <aside
      className="bg-background shadow-sheet @container flex min-h-0 flex-none flex-col overflow-hidden rounded-xl"
      aria-label="Right panel"
      data-beside
      style={{ width }}
    >
      <div
        className="@container/tabs border-border flex h-bar flex-none items-center gap-1 border-b px-2"
        data-tauri-drag-region
      >
        <div
          // Narrow, the tabs scroll sideways (the one on screen kept in view).
          ref={strip}
          className="relative flex min-w-0 items-center gap-0.5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
          role="tablist"
          aria-label="Surfaces"
        >
          {tabs.drawn.map(({ id, surface }) => {
            const leaving = !surfaceTabs.some((t) => t.id === id)
            const active = leaving ? id === tabs.prevActive : surfaces.active === surface
            return (
              <TabSlot
                key={id}
                className="flex flex-none"
                enter={tabs.entering.has(id)}
                leave={leaving}
                onGone={() => tabs.onGone(id)}
              >
                <SurfaceTab
                  surface={surface}
                  active={active}
                  count={surface === 'browser' ? 0 : cues.count[surface]}
                  cue={active ? undefined : cues.cue[surface]}
                  onSelect={() => surfaces.show(surface)}
                  onClose={() => surfaces.close(surface)}
                />
              </TabSlot>
            )
          })}
        </div>
        <AddSurface
          cues={cues}
          dot={
            (props.artifacts.unread && !surfaces.tabs.includes('browser')) ||
            (props.waits !== null && !surfaces.tabs.includes(props.waits))
          }
          onOpen={surfaces.show}
        />
      </div>
      {shown === 'artifacts' && (
        <div key={`${path ?? ''}:no-page`} className="nav-in flex min-h-0 flex-1 flex-col">
          <NoPage onGo={props.onVisit} />
        </div>
      )}
      {shown === null && (
        <div key={`${path ?? ''}:none`} className="nav-in flex min-h-0 flex-1 flex-col">
          <OpenSurface cues={cues} onOpen={surfaces.show} />
        </div>
      )}
      {typeof shown === 'object' && shown !== null && (
        <div key={`${path ?? ''}:browser`} className="nav-in flex min-h-0 flex-1 flex-col">
          {props.browser}
        </div>
      )}
      {shown === 'report' && report && (
        <div key={`${path ?? ''}:report-pane`} className="nav-in flex min-h-0 flex-1 flex-col">
          {report.body}
        </div>
      )}
      {/* A fresh container per workspace and view: WKWebView kept painting the old one. */}
      <div
        key={`${path ?? ''}:list:${typeof shown === 'object' ? 'browser' : shown}`}
        className="nav-in min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-4"
        hidden={shown !== 'changes' && shown !== 'checks'}
      >
        {/* A workspace or view shown draws at once; what arrives after (the list, a PR) fades in. */}
        <EnterScope>
          {shown === 'checks' && (
            <Head
              path={path}
              pr={pr}
              branch={props.branch}
              cleanup={props.cleanup}
              onChanged={props.onChanged}
              onError={props.onError}
              claude={props.claude}
              changes={changes}
              onAskPr={props.onAskPr}
              wsBranch={props.wsBranch}
              mergeAsk={props.mergeAsk}
              askSeen={askSeen}
            />
          )}
          <div className="flex flex-col gap-6 px-3 pt-4">
            {shown === 'checks' && pr && (
              <In enter="animate-in fade-in duration-160 ease-out">
                <Checks pr={pr} />
              </In>
            )}
            {shown === 'changes' && changes && (
              <In enter="animate-in fade-in duration-160 ease-out">
                <FileList changes={changes} onOpen={onOpenFile} actions={actions} />
              </In>
            )}
            {shown === 'changes' && changes === null && (
              <In enter="animate-in fade-in duration-160 ease-out">
                <Empty icon={FolderXIcon} text="Not a git repository" />
              </In>
            )}
            {shown === 'changes' && changes === undefined && (
              <div className="grid place-items-center pt-24" aria-label="Reading">
                {spinner}
              </div>
            )}
          </div>
        </EnterScope>
      </div>
      {typeof shown !== 'object' || shown === null ? setup : null}
    </aside>
  )
}
