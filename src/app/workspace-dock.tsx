// The foot of the right panel: the workspace's Setup, its dev Servers, and quick terminals, each
// inside the dock (never in the main tabs). The bar starts or stops the servers in one click,
// even while the dock is shut.
import { PlayIcon, PlusIcon, SquareIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Chevron } from '@/components/ui/chevron'
import { Collapse } from '@/components/ui/collapse'
import { IconButton } from '@/components/ui/icon-button'
import { Pressable } from '@/components/ui/pressable'
import { Tab, TabClose, tabFrame } from '@/components/ui/tab'
import { cn } from '@/lib/utils'

import type { Workspace } from '../model/catalog'
import type { SetupStatus } from './use-setup'
import type { TerminalTab } from './use-terminals'

import { SWAP } from '../cards/frame'
import { BoatPane } from './boat-pane'
import { Dot, type Tone } from './status-dot'
import { TerminalView } from './terminal-view'

/** The terminals the dock owns, by tag: the main tab bar leaves them out ('run': older builds). */
export const DOCK_TAGS: ReadonlySet<string> = new Set(['setup', 'run', 'dock'])

/** A dev server's output (`server:<app>`), shown in the dock's Servers pane. */
export const isServerTag = (tag: string | undefined) => tag?.startsWith('server:') === true

/** Whether the dock, not the main tab bar, shows a terminal with this tag. */
export const isDockTag = (tag: string | undefined) =>
  tag !== undefined && (DOCK_TAGS.has(tag) || isServerTag(tag))

type Pane = 'setup' | 'servers' | 'boat' | (string & {})

interface Props {
  /** The Servers pane has the whole panel to itself. */
  alone?: boolean
  workspace: Workspace
  projectName: string
  setup: SetupStatus | null
  /** The workspace's dock terminals, oldest first. */
  terms: TerminalTab[]
  attach: (tabId: string, el: HTMLElement, focus?: boolean) => () => void
  onSetupRun: () => void
  onSetupEdit: () => void
  onSetupAgent: () => void
  onNewTerminal: () => void
  onCloseTerminal: (id: string) => void
  /** The Servers pane, once the project's declaration has loaded. */
  servers: React.ReactNode
  /** Whether the project declares dev servers: the bar's button starts them. */
  serversDeclared: boolean
  /** One of them broke. */
  serversFailed?: boolean
  serversRunning: boolean
  serversBusy: boolean
  onServersStart: () => void
  onServersStop: () => void
  /** Opens the servers that answer in the panel; nothing while none does. */
  preview: React.ReactNode
}

function setupState(run: Workspace['setup'], running: boolean) {
  if (running) return { dot: 'working', said: 'running', text: 'Running…' } as const
  if (!run) return { dot: 'idle', said: 'never', text: 'Not run' } as const
  if (run.exitCode === 0) return { dot: 'done', said: 'ran fine', text: 'Ran fine' } as const
  const exit = `Exit ${run.exitCode ?? '?'}`
  return { dot: 'failing', said: exit.toLowerCase(), text: exit } as const
}

export function WorkspaceDock(props: Props) {
  const { alone = false, setup, terms, workspace } = props
  const [unfolded, setOpen] = useState(false)
  // null: the default pane, Servers, until the user picks one.
  const [pane, setPane] = useState<Pane | null>(null)
  const open = unfolded || alone
  // The terminal takes the keyboard only when the user picked it, never when a setup shows itself.
  const [picked, setPicked] = useState(false)
  const setupTerm = terms.findLast((t) => t.tag === 'setup')
  const quick = terms.filter((t) => t.tag === 'dock')
  const onBoat = workspace.boat !== null && workspace.boat !== undefined

  // A setup that starts shows itself; a terminal opened here too.
  const seen = useRef(new Set(terms.map((t) => t.id)))
  useEffect(() => {
    for (const t of terms) {
      if (seen.current.has(t.id)) continue
      seen.current.add(t.id)
      if (t.tag !== 'setup' && t.tag !== 'dock') continue
      setPane(t.tag === 'dock' ? t.id : (t.tag as Pane))
      setOpen(true)
      setPicked(t.tag === 'dock')
    }
  }, [terms])
  const shown: Pane =
    !alone &&
    pane !== null &&
    (pane === 'setup' || (pane === 'boat' && onBoat) || quick.some((t) => t.id === pane))
      ? pane
      : 'servers'

  const show = (next: Pane) => {
    setPicked(true)
    if (open && shown === next) return
    setPane(next)
    setOpen(true)
  }

  const s = setupState(workspace.setup, setupTerm !== undefined && setupTerm.exited === undefined)
  const term: TerminalTab | undefined =
    shown === 'setup' ? setupTerm : quick.find((t) => t.id === shown)

  /** The bar's one action: start or stop the dev servers, once declared. */
  const barButton = () => {
    if (!props.serversDeclared) return null
    if (props.serversRunning)
      return (
        <Button type="button" variant="outline" size="xs" onClick={props.onServersStop}>
          <SquareIcon className="size-2.5 fill-current" />
          Stop
        </Button>
      )
    return (
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={() => {
          props.onServersStart()
          show('servers')
        }}
        data-tip="Start this workspace's dev servers"
        data-tip-side="top"
        data-tip-align="end"
      >
        <PlayIcon className="size-3 fill-current" />
        Start
      </Button>
    )
  }

  let body: React.ReactNode = null
  if (open && shown === 'servers') body = props.servers
  if (open && shown === 'boat') body = <BoatPane key={workspace.id} workspace={workspace} />
  else if (open && term)
    body = (
      <TerminalView
        key={term.id}
        tabId={term.id}
        attach={props.attach}
        focus={picked}
        className="px-3 pt-2 pb-2"
      />
    )

  return (
    <div className={cn('flex flex-col', alone ? 'nav-in min-h-0 flex-1' : 'flex-none border-t')}>
      <div className={cn('h-bar flex items-stretch pr-2', alone && 'hidden')}>
        <Pressable
          className="text-faint hover:text-foreground flex w-8 flex-none items-center justify-center"
          aria-label={open ? 'Hide the dock' : 'Show the dock'}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <Chevron open={open} />
        </Pressable>
        <div
          role="tablist"
          aria-label="Dock"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        >
          <DockTab label="Setup" on={open && shown === 'setup'} onClick={() => show('setup')}>
            {setup?.exists === true && <TabDot tone={s.dot} />}
          </DockTab>
          <DockTab label="Servers" on={open && shown === 'servers'} onClick={() => show('servers')}>
            {props.serversBusy && <TabDot tone="working" />}
            {!props.serversBusy && props.serversFailed === true && <TabDot tone="failing" />}
            {!props.serversBusy && props.serversFailed !== true && props.serversRunning && (
              <TabDot tone="done" />
            )}
          </DockTab>
          {onBoat && (
            <DockTab label="Boat" on={open && shown === 'boat'} onClick={() => show('boat')} />
          )}
          {quick.map((t, i) => (
            <DockTab
              key={t.id}
              label={`Terminal ${i + 1}`}
              on={open && shown === t.id}
              onClick={() => show(t.id)}
              onClose={() => props.onCloseTerminal(t.id)}
            />
          ))}
          <IconButton
            label="New terminal"
            tip={false}
            className="text-faint"
            onClick={props.onNewTerminal}
          >
            <PlusIcon />
          </IconButton>
        </div>
        <span className="flex flex-none items-center gap-1">
          {props.preview}
          {barButton()}
        </span>
      </div>
      {alone ? (
        <div className="flex min-h-0 flex-1 flex-col">{props.servers}</div>
      ) : (
        <Collapse open={open}>
          {/* Another pane cross-fades in; the same one redrawn stays still. */}
          <div
            key={shown}
            className="animate-in fade-in flex h-[280px] flex-col border-t duration-120 ease-out"
          >
            {body ?? (
              <Empty>
                {shown === 'setup' && (
                  <SetupEmpty {...props} exists={setup?.exists === true} said={s.said} />
                )}
              </Empty>
            )}
          </div>
        </Collapse>
      )}
    </div>
  )
}

/** A tab's status dot: a new status cross-fades in place of the old one. */
function TabDot({ tone }: { tone: Tone }) {
  return (
    <span key={tone} className={cn(SWAP, 'flex')}>
      <Dot tone={tone} />
    </span>
  )
}

function DockTab({
  children,
  label,
  on,
  onClick,
  onClose,
}: {
  label: string
  on: boolean
  onClick: () => void
  onClose?: () => void
  children?: React.ReactNode
}) {
  return (
    <span className={cn(tabFrame(on), 'flex-none')}>
      <Tab active={on} onClick={onClick}>
        {label}
        {children}
      </Tab>
      {onClose && <TabClose label={label} onClose={onClose} />}
    </span>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <div className="text-muted-foreground flex max-w-[280px] flex-col items-center gap-3 text-center text-xs">
        {children}
      </div>
    </div>
  )
}

function SetupEmpty(props: Props & { exists: boolean; said: string }) {
  return (
    <>
      <span>
        {props.exists
          ? `Runs by itself in every new workspace of ${props.projectName}. Last run here: ${props.said}.`
          : 'A setup script installs what a fresh worktree lacks: dependencies, .env, caches.'}
      </span>
      <span className="flex flex-wrap justify-center gap-1.5">
        {props.exists && (
          <Button type="button" variant="secondary" onClick={props.onSetupRun}>
            Run setup
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={props.onSetupEdit}>
          {props.exists ? 'Edit' : 'Create script'}
        </Button>
        <Button type="button" variant="secondary" onClick={props.onSetupAgent}>
          Write it with a chat
        </Button>
      </span>
    </>
  )
}
