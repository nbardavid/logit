// Exits play too. A dialog, menu or popover the app mounts with `{open && <X />}` would
// vanish the moment it closes; inside `Presence` it stays drawn, closed, for its fade-out.
import {
  Children,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { cn } from '@/lib/utils'

const Closing = createContext(false)

/** True while what holds this is leaving: a dialog or menu inside gives `open={false}`. */
export const useClosing = () => useContext(Closing)

/** Whether a node is something to draw (`{x && <X />}` gives false, null or undefined). */
const drawn = (node: ReactNode) => node !== null && node !== undefined && node !== false

/**
 * Keeps the last thing drawn mounted for `ms` after it is gone, marked closing, so its exit
 * animation (Base UI's `data-closed`) plays. A new one arriving meanwhile takes its place.
 */
export function Presence({ children, ms = 160 }: { children: ReactNode; ms?: number }) {
  const shown = drawn(children)
  const [kept, setKept] = useState<ReactNode>(shown ? children : null)
  if (shown && kept !== children) setKept(children)

  useEffect(() => {
    if (shown || !drawn(kept)) return
    const t = setTimeout(() => setKept(null), ms)
    return () => clearTimeout(t)
  }, [shown, kept, ms])

  // One shape either way: what leaves is the same tree, re-rendered closed, not a new one.
  return <Closing value={!shown}>{shown ? children : kept}</Closing>
}

/** Each child its own `Presence`, by position: a row of `{open && <Dialog />}` that all fade out. */
export function Presences({ children }: { children: ReactNode }) {
  return Children.map(children, (child) => <Presence>{child}</Presence>)
}

/** A height that glides (300ms, rows and fade, no give): nothing under it jumps. */
export const FOLD =
  'grid transition-[grid-template-rows,opacity] duration-300 ease-glide motion-reduce:transition-[opacity]'

/**
 * Folds open when it gets something to draw and shut when it loses it, the last thing drawn
 * staying while it folds away. What is there when it mounts shows at once, unless it `enter`s.
 */
export function Fold({
  children,
  className,
  enter = false,
}: {
  children: ReactNode
  className?: string
  enter?: boolean
}) {
  const shown = drawn(children)
  const [kept, setKept] = useState<ReactNode>(shown ? children : null)
  if (shown && kept !== children) setKept(children)
  const [open, setOpen] = useState(shown && !enter)

  useEffect(() => {
    if (shown === open) return
    if (!shown) {
      setOpen(false)
      return
    }
    // Drawn shut first, then opened: the rows have somewhere to slide from.
    const frame = requestAnimationFrame(() => setOpen(true))
    return () => cancelAnimationFrame(frame)
  }, [shown, open])

  useEffect(() => {
    if (shown || !drawn(kept)) return
    const t = setTimeout(() => setKept(null), 320)
    return () => clearTimeout(t)
  }, [shown, kept])

  if (!drawn(kept)) return null
  return (
    <div
      className={cn(FOLD, open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}
      inert={!shown}
    >
      <div className={cn('min-h-0 overflow-hidden', className)}>{shown ? children : kept}</div>
    </div>
  )
}

/**
 * Where the user went lands: when `on` changes (another workspace, chat, tab or page), the
 * element fades in with a 4px rise (260ms, soft out), without remounting what is inside. Its
 * first draw is still: the window opens drawn.
 */
export function Arrive({
  children,
  className,
  on,
}: {
  children: ReactNode
  className?: string
  on: unknown
}) {
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef(on)
  useLayoutEffect(() => {
    if (Object.is(last.current, on)) return
    last.current = on
    arrive(ref.current)
  }, [on])
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}

/** Plays the arrival on an element: a fade and a 4px rise, only the fade when motion is reduced. */
export function arrive(el: HTMLElement | null, rise = 4) {
  if (el === null || typeof el.animate !== 'function') return
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || rise === 0
  el.animate(
    [
      { opacity: 0, transform: still ? 'none' : `translateY(${rise}px)` },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  )
}

/**
 * What changes in place (a title renamed, a label, a mark) cross-fades: drawn anew under
 * `on` with `swap-in`. Its first value draws still, so a list drawn at once does not shimmer.
 */
export function Swap({
  children,
  className,
  on,
}: {
  children: ReactNode
  className?: string
  on: unknown
}) {
  const [first] = useState(on)
  const [moved, setMoved] = useState(false)
  if (!moved && !Object.is(first, on)) setMoved(true)
  return (
    <span key={String(on)} className={cn(className, moved && 'swap-in')}>
      {children}
    </span>
  )
}
