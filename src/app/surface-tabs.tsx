// The right panel's surfaces as the user handles them: a tab each (closable), the "+" that
// opens another, and the "Open a surface" list an empty panel shows. A surface's letter opens
// it from the menu or from the list while it holds the keyboard.
import {
  FileTextIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  GlobeIcon,
  type LucideIcon,
  PlusIcon,
} from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'

import { IconButton } from '@/components/ui/icon-button'
import { Menu, MenuContent, MenuItem, MenuShortcut, MenuTrigger } from '@/components/ui/menu'
import { Pressable } from '@/components/ui/pressable'
import { Tab, TabClose, tabFrame } from '@/components/ui/tab'
import { Morph } from '@/lib/presence'
import { cn } from '@/lib/utils'

import { type Surface, SURFACES } from './browser-tabs'
import { countClass } from './file-list'
import { Dot } from './status-dot'

export const SURFACE: Record<Surface, { label: string; key: string; icon: LucideIcon }> = {
  browser: { icon: GlobeIcon, key: 'B', label: 'Browser' },
  git: { icon: GitBranchIcon, key: 'G', label: 'Git' },
  pr: { icon: GitPullRequestIcon, key: 'P', label: 'Pull request' },
  report: { icon: FileTextIcon, key: 'R', label: 'Report' },
}

/** The surface a plain letter names (no modifier), if any. */
export function surfaceKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  return SURFACES.find((s) => SURFACE[s].key === e.key.toUpperCase())
}

/** What each surface has to say beside its name: a count, or a cue of something new. */
export interface SurfaceCues {
  /** Surfaces with nothing to show, greyed in the lists. */
  disabled: ReadonlySet<Surface>
  count: Partial<Record<Surface, number>>
  /** Its own mark of something new (the Report's state, an unread page). */
  cue: Partial<Record<Surface, ReactNode>>
}

/** An open surface: its name (a count or cue after it), and × on hover to close it. */
export function SurfaceTab({
  active,
  count = 0,
  cue,
  onClose,
  onSelect,
  surface,
}: {
  surface: Surface
  active: boolean
  count?: number
  cue?: ReactNode
  onSelect: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  // The tab on screen stays in view, as it is picked and as the panel narrows.
  useEffect(() => {
    const el = ref.current
    const strip = el?.closest<HTMLElement>('[role=tablist]')
    if (!active || !el || !strip) return
    // Only the strip scrolls (scrollIntoView would move every scrolling ancestor too).
    const show = () => {
      const left = el.offsetLeft - strip.offsetLeft
      const right = left + el.offsetWidth
      if (left < strip.scrollLeft) strip.scrollLeft = left - 8
      else if (right > strip.scrollLeft + strip.clientWidth)
        strip.scrollLeft = right - strip.clientWidth + 8
    }
    show()
    const observer = new ResizeObserver(show)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [active])
  const { icon: Icon, label } = SURFACE[surface]
  const hasCue = cue !== undefined && cue !== null && cue !== false
  return (
    <div ref={ref} className={cn(tabFrame(active), 'min-w-0')}>
      <Tab
        active={active}
        onClick={onSelect}
        onAuxClick={(e) => {
          if (e.button === 1) onClose()
        }}
      >
        <Icon className="size-3.5 flex-none" />
        {label}
        <Morph on={`${count} ${hasCue ? 'cue' : ''}`} className="-ml-1.5 flex-none">
          <span className="flex items-center">
            {count > 0 && (
              <span className={cn(countClass, 'hidden pl-1.5 @[22rem]/tabs:inline')}>{count}</span>
            )}
            {hasCue && <span className="flex pl-1.5">{cue}</span>}
          </span>
        </Morph>
      </Tab>
      <TabClose label={label} onClose={onClose} />
    </div>
  )
}

/** A surface's row in the menu and in the list: icon, name, a cue, then its letter. */
function Row({ cues, surface }: { surface: Surface; cues: SurfaceCues }) {
  const { icon: Icon, key, label } = SURFACE[surface]
  return (
    <>
      <Icon />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {cues.cue[surface]}
      <MenuShortcut>{key}</MenuShortcut>
    </>
  )
}

/** The "+" after the tabs: every surface, by click or by its letter. */
export function AddSurface({
  cues,
  dot,
  onOpen,
}: {
  cues: SurfaceCues
  /** Something new waits behind a surface that is not open. */
  dot: boolean
  onOpen: (surface: Surface) => void
}) {
  const [open, setOpen] = useState(false)
  // A surface picked: the keyboard does not come back to "+" (its ring and tip would stay).
  const picked = useRef(false)
  const pick = (surface: Surface) => {
    picked.current = true
    onOpen(surface)
  }
  return (
    <Menu
      open={open}
      onOpenChange={(next) => {
        if (next) picked.current = false
        setOpen(next)
      }}
    >
      <MenuTrigger render={<IconButton className="relative flex-none" label="Open a surface" />}>
        <PlusIcon className="size-4" />
        {dot && (
          <span className="swap-in absolute top-1 right-1 flex">
            <Dot tone="done" label="New" />
          </span>
        )}
      </MenuTrigger>
      <MenuContent
        className="min-w-[220px]"
        finalFocus={() => !picked.current}
        onKeyDown={(e) => {
          const surface = surfaceKey(e)
          if (surface === undefined || cues.disabled.has(surface)) return
          e.preventDefault()
          setOpen(false)
          pick(surface)
        }}
      >
        {SURFACES.map((surface) => (
          <MenuItem
            key={surface}
            disabled={cues.disabled.has(surface)}
            onClick={() => pick(surface)}
          >
            <Row surface={surface} cues={cues} />
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  )
}

/** The empty panel: every surface as a row, its letter at its end. */
export function OpenSurface({
  cues,
  onOpen,
}: {
  cues: SurfaceCues
  onOpen: (surface: Surface) => void
}) {
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center px-6 pb-16"
      onKeyDown={(e) => {
        const surface = surfaceKey(e)
        if (surface === undefined || cues.disabled.has(surface)) return
        e.preventDefault()
        onOpen(surface)
      }}
    >
      <div className="flex w-full max-w-[280px] flex-col">
        <h2 className="text-foreground mb-3 text-center text-sm font-medium">Open a surface</h2>
        {SURFACES.map((surface) => (
          <Pressable
            key={surface}
            look="row"
            disabled={cues.disabled.has(surface)}
            className="focus-visible:bg-hover outline-none [&_svg]:size-3.5 [&_svg:not([class*='text-'])]:text-faint"
            onClick={() => onOpen(surface)}
          >
            <Row surface={surface} cues={cues} />
          </Pressable>
        ))}
      </div>
    </div>
  )
}
