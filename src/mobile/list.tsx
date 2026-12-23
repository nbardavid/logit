// The menu's pieces: a project's section, its Parked group, a workspace's row, and what the
// phone can still offer (install, notifications).
import { ChevronRightIcon } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'

import { FOLD } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { Catalog, Project, Signal, Workspace } from '../model/catalog'

import { rowTone, type Stop, STOP_WORD } from '../app/needs'
import { ageLabel, colourWord, metaStop, ProjectAvatar, workspaceFacts } from '../app/sidebar'
import { Dot, type Tone } from '../app/status-dot'
import { shownName } from './model'

/** Held for half a second: `run`, and the click that follows is not a tap. */
function useLongPress(run: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  return {
    cancel,
    fired: () => {
      const was = fired.current
      fired.current = false
      return was
    },
    start: () => {
      fired.current = false
      cancel()
      timer.current = setTimeout(() => {
        fired.current = true
        navigator.vibrate?.(10)
        run()
      }, 480)
    },
  }
}

export function Section({
  children,
  label,
  project,
  warn = false,
}: {
  label: string
  project?: Project
  warn?: boolean
  children: ReactNode
}) {
  return (
    <section className="pb-2">
      <h2
        className={cn(
          'flex h-10 items-end gap-2 px-4 pb-2 text-[13px] font-semibold',
          warn ? 'text-warn-ink' : 'text-faint'
        )}
      >
        {project !== undefined && <ProjectAvatar name={project.name} size="sm" />}
        <span className="truncate">{label}</span>
      </h2>
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

/** Parked workspaces: folded under their count, opened in place. */
export function Parked({ children, count }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className="text-muted-foreground active:bg-active flex h-11 w-full items-center gap-2.5 px-4 text-[15px] transition-colors duration-120"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="grid size-3.5 place-items-center">
          <ChevronRightIcon
            className={cn('size-4 transition-transform duration-180', open && 'rotate-90')}
          />
        </span>
        Parked
        <span className="text-label tabular-nums">{count}</span>
      </button>
      <div
        className={cn(FOLD, open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </div>
  )
}

const TONE_LABEL: Record<Tone, string> = {
  done: 'Done',
  failing: 'Blocked',
  idle: 'Idle',
  waiting: 'Waiting for you',
  working: 'Working',
}

const TINT: Partial<Record<Tone, string>> = {
  done: '[--tone:var(--good)]',
  failing: '[--tone:var(--critical)]',
  waiting: '[--tone:var(--warn)]',
}

const STOP_INK: Record<Stop, string> = {
  blocked: 'text-critical-ink',
  question: 'text-warn-ink',
  ready: 'text-good-ink',
  review: 'text-warn-ink',
}

/** Each level of a sub-workspace steps in this much. */
const STEP = 16

/**
 * A workspace, 44px: what its agent does (the loader, the waiting dot, the done dot while
 * unread), its task, bold while it asks; at the right its stop word, colour word and age.
 * While it asks something unseen, a wash of its tone from the left edge.
 */
export function Row({
  asks,
  catalog,
  depth,
  disabled,
  now,
  onMenu,
  onOpen,
  project,
  signal,
  stop: pageStop,
  ws,
}: {
  ws: Workspace
  depth: number
  catalog: Catalog
  /** Shown in "Needs you", where rows of every project meet. */
  project?: Project
  signal: Signal | null
  stop: Stop | null
  asks: boolean
  now: number
  disabled: boolean
  onOpen: () => void
  /** A long press: its menu, as the Mac's right-click. */
  onMenu: () => void
}) {
  const press = useLongPress(onMenu)
  const paused = ws.paused === true
  const stop = paused ? null : pageStop
  // Parked, only the working loader shows.
  const parkedTone = signal === 'working' ? 'working' : null
  const tone = paused ? parkedTone : rowTone(signal, stop)
  const facts = workspaceFacts(ws, catalog.chats)
  const word = colourWord(ws.path)
  const title = shownName(ws, catalog.chats)
  const shownStop = metaStop(stop, asks)
  const bold = !paused && (asks || signal === 'done')
  const tint = asks && tone !== null ? TINT[tone] : undefined
  return (
    <button
      type="button"
      disabled={disabled}
      data-workspace={ws.id}
      className="active:bg-active relative isolate flex h-11 w-full items-center gap-2.5 pr-4 text-left transition-colors duration-120"
      style={{ paddingLeft: 16 + depth * STEP }}
      onClick={() => {
        if (!press.fired()) onOpen()
      }}
      onContextMenu={(e) => e.preventDefault()}
      onTouchStart={press.start}
      onTouchMove={press.cancel}
      onTouchEnd={press.cancel}
    >
      {tint !== undefined && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(90deg,color-mix(in_srgb,var(--tone)_24%,transparent),transparent_72%)]',
            tint
          )}
        />
      )}
      {depth > 0 && (
        // The hairline elbow from the workspace that started it.
        <span
          aria-hidden="true"
          className="border-line-strong pointer-events-none absolute top-0 h-1/2 w-2 rounded-bl-[4px] border-b border-l"
          style={{ left: 16 + (depth - 1) * STEP + 6 }}
        />
      )}
      <span className="grid size-3.5 flex-none place-items-center">
        {tone !== null && <Dot tone={tone} label={TONE_LABEL[tone]} />}
      </span>
      {project !== undefined && <ProjectAvatar name={project.name} size="sm" />}
      <span
        className={cn(
          'min-w-0 flex-1 truncate text-[16px] leading-5',
          bold ? 'text-foreground font-semibold' : 'text-ink-soft',
          paused && 'opacity-60'
        )}
      >
        {title}
      </span>
      <span
        className={cn(
          'text-label flex max-w-[48%] min-w-0 flex-none items-center gap-1 text-[13px] tabular-nums',
          paused && 'opacity-60'
        )}
      >
        {shownStop !== null && (
          <>
            <span
              className={cn(
                'truncate',
                asks ? cn(STOP_INK[shownStop], 'font-medium') : 'text-muted-foreground'
              )}
            >
              {STOP_WORD[shownStop]}
            </span>
            <span aria-hidden="true">·</span>
          </>
        )}
        {title !== word && word !== '' && (
          <>
            <span className={cn('truncate', shownStop !== null && 'hidden min-[400px]:inline')}>
              {word}
            </span>
            <span
              aria-hidden="true"
              className={cn(shownStop !== null && 'hidden min-[400px]:inline')}
            >
              ·
            </span>
          </>
        )}
        <span className="flex-none">{ageLabel(facts.activeAt, now)}</span>
      </span>
    </button>
  )
}

/** One thing the phone can still do for the user (install, notifications): a quiet row. */
export function Offer({
  hint,
  icon,
  label,
  onClick,
}: {
  icon: ReactNode
  label: string
  hint: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="bg-active text-foreground animate-in fade-in flex h-11 w-full items-center gap-3 rounded-[10px] px-3.5 text-left text-[15px] font-medium duration-200 active:opacity-70"
      onClick={onClick}
    >
      <span className="text-muted-foreground grid size-4 flex-none place-items-center">{icon}</span>
      <span className="flex-none">{label}</span>
      <span className="text-label min-w-0 flex-1 truncate text-right text-[13px] font-normal">
        {hint}
      </span>
    </button>
  )
}
