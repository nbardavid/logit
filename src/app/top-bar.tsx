import type { ReactNode } from 'react'

import { GitCompareArrowsIcon, PanelLeftIcon, PanelRightIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

import { Dot, type Tone } from './status-dot'

interface Props {
  /** The page on screen (Settings, a diff), set in bold. */
  title: string | undefined
  /** The workspace on screen: said beside the sidebar's toggle while the sidebar is hidden. */
  place?: string
  /** The tabs, between the title and the switches. */
  children?: ReactNode
  sideOpen: boolean
  /** Shown only beside the terminal, where the git panel can sit. */
  gitOpen: boolean | null
  /** Something waits in the shut panel: what it says, and its dot's colour. */
  mark?: { text: string; tone: Tone } | null
  /** Whether there is a workspace whose diff to review. */
  canDiff: boolean
  /** A clean tree: Diff has nothing to show, and says so. */
  noChanges: boolean
  gitMode: boolean
  onShowSide: () => void
  onToggleGit: () => void
  onGitMode: () => void
  /** Shown first among the switches: the update pill. */
  tools?: ReactNode
}

/** A borderless switch of the top bar (Diff, the update pill); `on` while what it shows is. */
export const barButtonClass = (on: boolean) =>
  cn(
    'text-faint h-7 gap-1.5 px-2 text-sm disabled:opacity-100',
    on && 'bg-muted hover:bg-muted text-foreground'
  )

/** The window's top row: where you are, its tabs, and the switches for what sits around them. */
export function TopBar(props: Props) {
  return (
    <header
      className={cn(
        'flex h-bar flex-none items-center gap-1.5 border-b pr-2 pl-3',
        // Beside the right panel, the sheet draws its own hairline (`SheetGround`).
        !props.gitMode && 'border-transparent'
      )}
      data-tauri-drag-region
    >
      {/* With the sidebar hidden: room for the traffic lights, its toggle, the workspace. It
          takes its room at once, as the sidebar's layout does (the whole pane slides with the
          sidebar, so nothing reflows mid-way), and fades in or out. The header's gap after it
          is its own, to shut with it. */}
      <div
        className={cn(
          '-mr-1.5 grid flex-none transition-[opacity] duration-200 ease-in-out motion-reduce:transition-none',
          props.sideOpen ? 'grid-cols-[0fr] opacity-0' : 'grid-cols-[1fr] opacity-100'
        )}
        inert={props.sideOpen}
        data-tauri-drag-region
      >
        <div className="min-w-0 overflow-hidden" data-tauri-drag-region>
          {/* Its toggle starts where the sidebar's does: the sheet sits a gap less 1px in, the
              header's own padding (12px) after it. */}
          <div
            className="flex items-center gap-1.5 pr-1.5 pl-[calc(var(--lights)-var(--gap)+1px-12px)]"
            data-tauri-drag-region
          >
            <IconButton
              size="icon"
              className="flex-none"
              label="Show the sidebar (⌘S)"
              tip="Show sidebar · ⌘S"
              onClick={props.onShowSide}
            >
              <PanelLeftIcon className="size-4" />
            </IconButton>
            {props.place !== undefined && (
              <span
                className="text-foreground mr-1.5 max-w-[220px] flex-none truncate text-base font-semibold whitespace-nowrap"
                data-tauri-drag-region
              >
                {props.place}
              </span>
            )}
          </div>
        </div>
      </div>
      {props.title !== undefined && (
        <span
          className="text-foreground mr-1.5 ml-1 max-w-[220px] flex-none truncate text-base font-semibold"
          data-tauri-drag-region
        >
          {props.title}
        </span>
      )}
      <div className="flex min-w-0 flex-1 self-stretch">{props.children}</div>
      <span className="ml-2 flex flex-none items-center gap-1.5" data-rides>
        {props.tools}
        {props.canDiff && (
          // A disabled button gets no hover of its own: the tip says why on its wrapper.
          <span
            className="swap-in flex"
            data-tip={props.noChanges ? 'No changes' : 'Review the diff · ⌘G'}
          >
            <Button
              variant="ghost"
              className={cn(barButtonClass(props.gitMode), 'disabled:opacity-45')}
              aria-pressed={props.gitMode}
              disabled={props.noChanges}
              onClick={props.onGitMode}
            >
              <GitCompareArrowsIcon className="size-4" />
              Diff
            </Button>
          </span>
        )}
        {props.gitOpen !== null && (
          <IconButton
            size="icon"
            // The panel itself says it is open: the button only darkens.
            className="swap-in relative aria-pressed:bg-transparent aria-pressed:hover:bg-hover"
            label={props.mark ? `${props.mark.text} (⌥⌘B)` : 'Right panel (⌥⌘B)'}
            aria-pressed={props.gitOpen}
            tip={`${props.mark?.text ?? 'Right panel'} · ⌥⌘B`}
            tipAlign="end"
            onClick={props.onToggleGit}
          >
            <PanelRightIcon className="size-4" />
            {props.mark && (
              <span className="swap-in absolute top-1 right-1 flex">
                <Dot tone={props.mark.tone} />
              </span>
            )}
          </IconButton>
        )}
      </span>
    </header>
  )
}
