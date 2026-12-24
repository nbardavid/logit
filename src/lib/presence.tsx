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

import { Collapse } from '@/components/ui/collapse'
import { arrived, carry, GLIDE, onItsWay, slideFrom, still } from '@/lib/motion'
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
export function Presence({ children, ms = 110 }: { children: ReactNode; ms?: number }) {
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
    const t = setTimeout(() => setKept(null), 220)
    return () => clearTimeout(t)
  }, [shown, kept])

  if (!drawn(kept)) return null
  return (
    <Collapse glide open={open} inert={!shown} inner={className}>
      {shown ? children : kept}
    </Collapse>
  )
}

/**
 * Where the user went comes from its own side: when `on` changes (another workspace, chat, tab
 * or page), the element slides in a few px from where it is in the list (`at`: down it, then
 * across the tabs), without remounting what is inside. It is whole from the first frame, never
 * faded in: a click shows what it asked for at once. Its first draw is still.
 */
export function Arrive({
  at = HERE,
  children,
  className,
  on,
}: {
  at?: readonly [down: number, across: number]
  children: ReactNode
  className?: string
  on: unknown
}) {
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef(on)
  const [down, across] = at
  const from = useRef(at)
  useLayoutEffect(() => {
    const [wasDown, wasAcross] = from.current
    from.current = [down, across]
    if (Object.is(last.current, on)) return
    last.current = on
    const el = ref.current
    if (el === null || typeof el.animate !== 'function') return
    const y = Math.sign(down - wasDown)
    const x = y === 0 ? Math.sign(across - wasAcross) : 0
    slideFrom(el, x * 14, y * 10)
  }, [on, down, across])
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}

const HERE = [0, 0] as const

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

/**
 * A label inside something sized by it (a button): it cross-fades as `Swap`, and the width
 * goes with it, so the button turns into the next one rather than jumping to it.
 */
export function Morph({
  children,
  className,
  on,
}: {
  children: ReactNode
  className?: string
  on: string
}) {
  const box = useRef<HTMLSpanElement>(null)
  const last = useRef<{ on: string; width: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (el === null) return
    const was = last.current
    // Turned again midway, it goes on from the width it is drawn with.
    const from = was === null ? 0 : el.offsetWidth
    if (was?.on === on) return
    for (const a of el.getAnimations()) a.cancel()
    const width = el.offsetWidth
    last.current = { on, width }
    if (was === null || still()) return
    const start = from === width ? was.width : from
    el.animate(
      [
        { overflow: 'clip', width: `${start}px` },
        { overflow: 'clip', width: `${width}px` },
      ],
      GLIDE
    )
  }, [on])
  return (
    <span ref={box} className={cn('inline-flex justify-center', className)}>
      <Swap on={on} className="inline-flex items-center gap-1.5 whitespace-nowrap">
        {children}
      </Swap>
    </span>
  )
}

/**
 * A prompt's bubble. Just sent, it is the words themselves that leave the field they were typed
 * in and come here (`leave('prompt')`); else it rises in when `enter`, or is simply there.
 */
export function Sent({
  children,
  className,
  enter = true,
}: {
  children: ReactNode
  className: string
  enter?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [sent] = useState(() => onItsWay('prompt'))
  useLayoutEffect(() => {
    const el = box.current
    const from = sent ? arrived('prompt') : null
    if (el === null || from === null) return
    // Once the chat has scrolled to it, before anything is painted.
    queueMicrotask(() => {
      if (!el.isConnected) return
      const pad = getComputedStyle(el)
      const copy = el.cloneNode(true) as HTMLElement
      carry(
        copy,
        {
          left: from.left - Number.parseFloat(pad.paddingLeft),
          top: from.top - Number.parseFloat(pad.paddingTop),
        },
        el
      )
      // Bare words as they leave the field; the bubble is there once they are out of it.
      copy.animate([{ backgroundColor: 'transparent' }, {}], { duration: 100 })
    })
  }, [sent])
  return (
    <div
      ref={box}
      className={cn(
        className,
        enter && !sent && 'animate-in fade-in slide-in-from-bottom-[6px] duration-200 ease-out'
      )}
    >
      {children}
    </div>
  )
}
