import { MessageCircleIcon, PlusIcon, SquareTerminalIcon } from 'lucide-react'
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { Tab, TabClose, tabFrame } from '@/components/ui/tab'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { usePill } from '@/lib/motion'
import { Morph, Swap } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { Signal } from '../model/catalog'

import { StatusDot } from './status-dot'

/** A terminal tab of the daemon, or a native chat of this window. */
export interface TabItem {
  id: string
  title: string
  chat: boolean
  signal: Signal | null
}

interface Props {
  items: TabItem[]
  activeId: string | undefined
  /** The tab waiting for a second close: its agent is still working. */
  armedId: string | null
  renamingId: string | null
  onSelect: (item: TabItem) => void
  onClose: (item: TabItem) => void
  onMenu: (item: TabItem, x: number, y: number) => void
  onRename: (item: TabItem) => void
  /** A new title, or null when renaming was dropped. */
  onRenamed: (item: TabItem, title: string | null) => void
  /** Opens the assistant menu under the + button. */
  onNew: (anchor: { left: number; top: number }) => void
}

/** Below this, a tab says too little: the ones that would go under it wait in "+N". */
const TAB_MIN = 100
/** The "+N" button's room. */
const MORE_WIDTH = 40

/**
 * Which tabs the bar shows in `width` px, and which wait in the "+N" menu. The one on screen
 * always shows, at its own width (`activeWidth`); then the first others, as many as keep
 * ~100px each. The bar keeps its order.
 */
export function splitTabs<T extends { id: string }>(
  items: T[],
  activeId: string | undefined,
  width: number,
  activeWidth = TAB_MIN
): { shown: T[]; hidden: T[] } {
  const active = items.find((t) => t.id === activeId)
  const own = active ? activeWidth : 0
  const others = items.filter((t) => t !== active)
  if (own + others.length * TAB_MIN <= width) return { hidden: [], shown: items }
  const fit = Math.max(0, Math.floor((width - MORE_WIDTH - own) / TAB_MIN))
  const kept = new Set<T>(others.slice(0, active ? fit : Math.max(fit, 1)))
  if (active) kept.add(active)
  return {
    hidden: items.filter((t) => !kept.has(t)),
    shown: items.filter((t) => kept.has(t)),
  }
}

/**
 * The tabs as drawn: `next`, with each of `prev` that left it kept in its place (after the
 * last neighbour that stayed) while it slides shut.
 */
export function withLeaving<T extends { id: string }>(prev: readonly T[], next: readonly T[]): T[] {
  const out = [...next]
  for (const [i, t] of prev.entries()) {
    if (out.some((o) => o.id === t.id)) continue
    const before = prev.slice(0, i).findLast((p) => out.some((o) => o.id === p.id))
    out.splice(before ? out.findIndex((o) => o.id === before.id) + 1 : 0, 0, t)
  }
  return out
}

/**
 * What the bar draws after a change, from what it drew last (`prev`, and the ids of every
 * tab then): the tabs `shown`, each tab closed since still in its place while it slides shut
 * (until `gone`), and which tabs just opened (`entering`). A tab that only moved into or out
 * of "+N" (a window resized) neither enters nor leaves: it is there or not, at once. A wholly
 * new set (another workspace) just shows.
 */
export function tabsToDraw<T extends { id: string }>(
  prev: { drawn: readonly T[]; ids: readonly string[] },
  items: readonly T[],
  shown: readonly T[],
  gone: ReadonlySet<string>
): { drawn: T[]; entering: ReadonlySet<string> } {
  const ids = new Set(items.map((t) => t.id))
  const kept = prev.drawn.filter(
    (t) => shown.some((s) => s.id === t.id) || (!ids.has(t.id) && !gone.has(t.id))
  )
  if (!kept.some((t) => shown.some((s) => s.id === t.id))) {
    return { drawn: [...shown], entering: new Set() }
  }
  return {
    drawn: withLeaving(kept, shown),
    entering: new Set(shown.filter((t) => !prev.ids.includes(t.id)).map((t) => t.id)),
  }
}

/** The tabs a bar draws: a tab closed slides shut in place, a new one slides open (`TabSlot`). */
export function useDrawnTabs<T extends { id: string }>(
  items: readonly T[],
  shown: readonly T[],
  activeId: string | undefined
) {
  const last = useRef<{
    activeId: string | undefined
    drawn: readonly T[]
    ids: readonly string[]
  }>({ activeId, drawn: shown, ids: items.map((t) => t.id) })
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const { drawn, entering } = tabsToDraw(last.current, items, shown, gone)
  const prevActive = last.current.activeId
  // One that comes back is not gone any more: closed again, it slides shut again.
  if (items.some((t) => gone.has(t.id)))
    setGone(new Set([...gone].filter((id) => !items.some((t) => t.id === id))))
  useLayoutEffect(() => {
    last.current = { activeId, drawn, ids: items.map((t) => t.id) }
  })
  return {
    drawn,
    entering,
    onGone: (id: string) => setGone((g) => new Set(g).add(id)),
    /** What was on screen before: a tab that leaves keeps the look it had. */
    prevActive,
  }
}

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** What a slide sets on a slot, and gives back. */
const SLIDING = ['max-width', 'min-width', 'opacity', 'overflow', 'transition']

/**
 * A tab's slot: it grows from nothing as it opens and shrinks to nothing as it closes
 * (DESIGN.md: 160ms ease-out, width and a fade), its neighbours following.
 */
export function TabSlot({
  children,
  className,
  enter,
  leave,
  onContextMenu,
  onGone,
  onWidth,
}: {
  enter: boolean
  leave: boolean
  onGone: () => void
  /** Its own width (not a slide's), whenever it changes: given to the tab on screen. */
  onWidth?: (width: number) => void
  className: string
  onContextMenu?: (e: MouseEvent) => void
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const gone = useRef(onGone)
  gone.current = onGone
  const report = useRef(onWidth)
  report.current = onWidth
  const tells = onWidth !== undefined
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    // Mid-slide, the slot is as wide as the slide: its own width was told before it began.
    const measure = () => el.style.maxWidth === '' && report.current?.(el.offsetWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tells])
  // Each slide runs once (StrictMode runs effects twice, the second mid-slide).
  const slid = useRef<'enter' | 'leave' | null>(null)
  const halt = useRef(() => {})
  const slide = (from: number, to: number, end: () => void) => {
    const el = box.current
    if (!el) return
    Object.assign(el.style, {
      maxWidth: `${from}px`,
      minWidth: '0px',
      opacity: from === 0 ? '0' : '1',
      // Wider than its room, its button would have the bar scroll to it.
      overflow: 'clip',
    })
    el.getBoundingClientRect()
    el.style.transition = 'max-width 160ms ease-out, opacity 160ms ease-out'
    Object.assign(el.style, { maxWidth: `${to}px`, opacity: to === 0 ? '0' : '1' })
    let done = false
    const finish = () => {
      if (done) return
      done = true
      el.removeEventListener('transitionend', onEnd)
      end()
    }
    const onEnd = (e: TransitionEvent) => {
      if (e.target === el && e.propertyName === 'max-width') finish()
    }
    el.addEventListener('transitionend', onEnd)
    // A tab scrolled out of sight may never report its end.
    setTimeout(finish, 220)
    halt.current = () => {
      done = true
      el.removeEventListener('transitionend', onEnd)
    }
  }
  const rest = () => {
    for (const p of SLIDING) box.current?.style.removeProperty(p)
  }
  useLayoutEffect(() => {
    const el = box.current
    if (!enter || !el || still() || slid.current !== null) return
    slid.current = 'enter'
    report.current?.(el.offsetWidth)
    slide(0, el.offsetWidth, rest)
  }, [enter])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (!leave) {
      // Opened again as it was closing: it is there, whole.
      if (slid.current !== 'leave') return
      slid.current = null
      halt.current()
      rest()
      return
    }
    if (slid.current === 'leave') return
    slid.current = 'leave'
    if (still()) gone.current()
    else slide(el.offsetWidth, 0, () => gone.current())
  }, [leave])
  return (
    <div ref={box} className={className} inert={leave} onContextMenu={onContextMenu} data-rides>
      {children}
    </div>
  )
}

/** A 16px fade on the side where tabs scroll out of sight. */
function edgeMask(left: boolean, right: boolean): CSSProperties | undefined {
  if (!left && !right) return undefined
  const mask = `linear-gradient(to right, ${left ? 'transparent' : '#000'}, #000 16px, #000 calc(100% - 16px), ${right ? 'transparent' : '#000'})`
  return { maskImage: mask }
}

/** A name edited in place: Enter or a click away keeps it (trimmed), Esc drops it (null). */
export function RenameField({
  className,
  label,
  onDone,
  value,
}: {
  value: string
  label: string
  className?: string
  onDone: (name: string | null) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  // Focus first: `/rename` starts it while the composer has the focus.
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  return (
    <Input
      ref={field}
      className={cn(
        'bg-hover text-foreground h-auto flex-1 rounded-md border-0 px-1.5 py-0.75 ring-1 ring-line-strong ring-inset focus-visible:ring-1 focus-visible:ring-line-strong',
        className
      )}
      aria-label={label}
      defaultValue={value}
      spellCheck={false}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          // Dropped: the blur that follows changes nothing.
          e.currentTarget.dataset.dropped = ''
          onDone(null)
        }
      }}
      onBlur={(e) => {
        if (e.currentTarget.dataset.dropped === undefined) onDone(e.currentTarget.value.trim())
      }}
    />
  )
}

/**
 * A tab's button: its title (cut only when the bar is full) and its status; a terminal's has
 * its icon first, the one mark that tells the two kinds apart. On hover: the whole title and
 * its ⌃1–9 key. The tooltip is a popup: the bar scrolls, and
 * would clip a `data-tip`.
 */
function TabButton({
  active,
  armed,
  index,
  item,
  onRename,
  onSelect,
}: {
  item: TabItem
  /** Its place in the bar: the first nine answer to ⌃1–9. */
  index: number
  active: boolean
  armed: boolean
  onSelect: () => void
  onRename: () => void
}) {
  const title = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  // Whether the title is cut, kept as the tab resizes: the tooltip shows only then.
  useEffect(() => {
    const el = title.current
    if (!el) return
    const measure = () => setCut(el.scrollWidth > el.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [item.title])
  return (
    <Tooltip disabled={armed || (!cut && index >= 9)}>
      <TooltipTrigger
        render={
          <Tab
            active={active}
            className="my-auto max-w-[240px]"
            onClick={onSelect}
            onDoubleClick={onRename}
          />
        }
      >
        {!item.chat && <SquareTerminalIcon className="size-3.5 shrink-0 opacity-70" />}
        {/* Both labels in one cell, cross-fading: the title alone sizes the tab, so arming
            it moves nothing; the question truncates in the title's room. */}
        <span className="grid min-w-0">
          <span
            ref={title}
            className={cn(
              'col-start-1 row-start-1 truncate transition-opacity duration-120 ease-out',
              armed && 'opacity-0'
            )}
          >
            <Swap on={item.title}>{item.title}</Swap>
          </span>
          <span
            className={cn(
              'text-critical col-start-1 row-start-1 w-0 min-w-full truncate transition-opacity duration-120 ease-out',
              !armed && 'opacity-0'
            )}
            aria-hidden={!armed}
          >
            Close? ⌘W again
          </span>
        </span>
        {/* It makes its own room as it comes and goes: the tabs after it never jump. */}
        <Morph on={item.signal ?? ''} className="-ml-1.5 flex-none">
          {item.signal && (
            <span className="flex pl-1.5">
              <StatusDot signal={item.signal} />
            </span>
          )}
        </Morph>
      </TooltipTrigger>
      {/* The whole title, wrapped: a tip that cuts it would only repeat the tab. */}
      <TooltipContent className="max-w-[360px] items-start whitespace-normal">
        <span className="min-w-0 wrap-break-word">{item.title}</span>
        {index < 9 && (
          <Kbd onInk className="flex-none">
            ⌃{index + 1}
          </Kbd>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

export function TabBar(props: Props) {
  const { activeId, armedId, items, renamingId } = props
  const room = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  usePill(strip, activeId)
  const [width, setWidth] = useState(Infinity)
  // The tab on screen keeps its title's width: what is left is shared by the others.
  const [activeWidth, setActiveWidth] = useState<number>()
  const [fade, setFade] = useState({ left: false, right: false })
  const { hidden, shown } = splitTabs(items, activeId, width, activeWidth)
  const activeTitle = items.find((t) => t.id === activeId)?.title
  const { drawn, entering, onGone, prevActive } = useDrawnTabs(items, shown, activeId)

  // The room the tabs have: everything but the + after them.
  useEffect(() => {
    const el = room.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth - 36))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const edges = () => {
    const el = strip.current
    if (!el) return
    const left = el.scrollLeft > 0
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setFade((f) => (f.left === left && f.right === right ? f : { left, right }))
  }
  // The tab on screen is brought into view whenever it or the bar changes (a long rename or
  // "Close?" can still push it out); a scroll by hand is left alone otherwise. Its width comes
  // from its slot (onWidth), whatever changed it: its title, its status dot, a font.
  useLayoutEffect(() => {
    // Not a closing tab sliding shut (inert), which keeps its old look.
    const tab = strip.current?.querySelector(':not([inert]) > [role=tab][aria-selected=true]')
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    edges()
  }, [activeId, activeTitle, armedId, renamingId, shown.length, width])

  return (
    <div className="flex min-w-0 flex-1 items-stretch" ref={room}>
      <div
        ref={strip}
        className="relative flex min-w-0 flex-[0_1_auto] items-stretch gap-0.5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
        role="tablist"
        aria-label="Tabs"
        style={edgeMask(fade.left, fade.right)}
        onScroll={edges}
      >
        {drawn.map((item) => {
          const leaving = !shown.includes(item)
          const index = items.indexOf(item)
          // A closing tab keeps the look it had, so it shrinks from where it was.
          const active = leaving ? item.id === prevActive : item.id === activeId
          const armed = item.id === armedId
          return (
            // The tab on screen keeps its title's width (up to 240px); the others share what
            // is left evenly, each stopping at its own width, down to 72px.
            <TabSlot
              key={item.id}
              enter={entering.has(item.id)}
              leave={leaving}
              onGone={() => onGone(item.id)}
              onWidth={active && !leaving ? setActiveWidth : undefined}
              className={cn(
                tabFrame(active),
                'max-w-max min-w-[72px]',
                active ? 'flex-none' : 'flex-[1_1_0%]'
              )}
              onContextMenu={(e) => {
                e.preventDefault()
                if (!leaving) props.onMenu(item, e.clientX, e.clientY)
              }}
            >
              {item.id === renamingId ? (
                <RenameField
                  className="mr-1 ml-1.5 font-medium"
                  label="Tab name"
                  value={item.title}
                  onDone={(title) => props.onRenamed(item, title === '' ? null : title)}
                />
              ) : (
                <TabButton
                  item={item}
                  index={index}
                  active={active}
                  armed={armed}
                  onSelect={() => props.onSelect(item)}
                  onRename={() => props.onRename(item)}
                />
              )}
              <TabClose label={item.title} onClose={() => props.onClose(item)} />
            </TabSlot>
          )
        })}
      </div>
      {hidden.length > 0 && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground my-auto flex-none px-1.5 tabular-nums"
                aria-label={`${hidden.length} more tabs`}
                data-rides
              />
            }
          >
            +{hidden.length}
          </MenuTrigger>
          <MenuContent align="end" className="max-w-[360px]">
            {hidden.map((item) => {
              const Icon = item.chat ? MessageCircleIcon : SquareTerminalIcon
              const index = items.indexOf(item)
              return (
                <MenuItem key={item.id} onClick={() => props.onSelect(item)}>
                  <Icon />
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  {item.signal && <StatusDot signal={item.signal} />}
                  {index < 9 && <Kbd>⌃{index + 1}</Kbd>}
                </MenuItem>
              )
            })}
          </MenuContent>
        </Menu>
      )}
      <IconButton
        size="icon"
        className="mx-1 my-auto"
        label="New tab"
        aria-haspopup="menu"
        data-rides
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          props.onNew({ left: box.left, top: box.bottom + 4 })
        }}
        tip={false}
      >
        <PlusIcon className="size-4" />
      </IconButton>
    </div>
  )
}
