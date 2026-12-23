// Panels under the finger: a side panel or a sheet follows the touch, then goes where it was
// thrown. The panel's own classes hold its two places; while a finger holds it, inline styles
// take over, and letting go removes them so the class's transition carries it the rest.
import { useRef } from 'react'
import { flushSync } from 'react-dom'

export type Edge = 'left' | 'right' | 'bottom'

/** The panel a finger took, and whether it was open then. */
export interface Grab {
  panel: HTMLElement
  edge: Edge
  open: boolean
}

/** Faster than this (panel lengths per ms) is a throw: its direction decides, not the place. */
const THROW = 0.0009
/** A finger moves this far before it is a drag, not a tap. */
const SLOP = 8
/** Still for this long before letting go, it was put down, not thrown. */
const REST = 80
const SLIDE = 260

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

/** Whether a panel let go `out` of the way in (0 to 1), at `speed` (per ms), ends open. */
export const settles = (out: number, speed: number) =>
  Math.abs(speed) > THROW ? speed > 0 : out > 0.5

/** How long the rest of the way takes: a throw keeps its pace, never slower than a tap's. */
export const restOf = (left: number, speed: number) =>
  Math.round(speed === 0 ? SLIDE : clamp((left / Math.abs(speed)) * 2.5, 120, SLIDE))

/** How much further in a move of `dx`, `dy` brings a panel of this size. */
export function inward(edge: Edge, dx: number, dy: number, size: { w: number; h: number }) {
  if (edge === 'bottom') return -dy / size.h
  return (edge === 'left' ? dx : -dx) / size.w
}

function away(edge: Edge, out: number) {
  const gone = `${(1 - out) * 100}%`
  if (edge === 'bottom') return `0 ${gone}`
  return edge === 'left' ? `-${gone} 0` : `${gone} 0`
}

/** A panel's veil is drawn right before it (`panels.tsx`). */
const withVeil = (panel: HTMLElement) =>
  [panel, panel.previousElementSibling].filter((el) => el instanceof HTMLElement)

function hold({ edge, panel }: Grab, out: number) {
  const [, veil] = withVeil(panel)
  panel.style.transition = 'none'
  panel.style.translate = away(edge, out)
  if (veil === undefined) return
  veil.style.transition = 'none'
  veil.style.opacity = String(out)
}

function letGo(panel: HTMLElement, ms: number) {
  for (const el of withVeil(panel)) {
    el.style.transition = ''
    el.style.translate = ''
    el.style.opacity = ''
    el.style.transitionDuration = `${ms}ms`
    setTimeout(() => {
      el.style.transitionDuration = ''
    }, ms + 40)
  }
}

interface Touching {
  x: number
  y: number
  target: EventTarget | null
  grab: Grab | null
  out: number
  speed: number
  at: number
}

/**
 * The touch handlers of an element whose fingers move panels. `pick` says which one, once the
 * finger's direction is known (null leaves it to the page); `settle` puts its new state in.
 */
export function useDrag({
  pick,
  settle,
}: {
  pick: (dx: number, dy: number, target: EventTarget | null) => Grab | null
  settle: (edge: Edge, open: boolean) => void
}) {
  const now = useRef<Touching | null>(null)
  const end = (at: number, cancelled: boolean) => {
    const t = now.current
    now.current = null
    if (t?.grab == null) return
    const { edge, open, panel } = t.grab
    const speed = at - t.at > REST ? 0 : t.speed
    const next = cancelled ? open : settles(t.out, speed)
    // The state first: its class is where the panel goes once the finger's styles are gone.
    if (next !== open) flushSync(() => settle(edge, next))
    letGo(panel, restOf(next ? 1 - t.out : t.out, cancelled ? 0 : speed))
  }
  return {
    onTouchCancel: (e: React.TouchEvent) => end(e.timeStamp, true),
    onTouchEnd: (e: React.TouchEvent) => end(e.timeStamp, false),
    onTouchMove: (e: React.TouchEvent) => {
      const t = now.current
      const finger = e.touches[0]
      if (t === null || finger === undefined) return
      const dx = finger.clientX - t.x
      const dy = finger.clientY - t.y
      if (t.grab === null) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return
        t.grab = pick(dx, dy, t.target)
        if (t.grab === null) {
          now.current = null
          return
        }
        // From here, not from where it touched: the panel does not jump the slop.
        t.x = finger.clientX
        t.y = finger.clientY
        t.out = t.grab.open ? 1 : 0
        t.at = e.timeStamp
        hold(t.grab, t.out)
        return
      }
      const { edge, open, panel } = t.grab
      const size = { h: panel.offsetHeight, w: panel.offsetWidth }
      const out = clamp((open ? 1 : 0) + inward(edge, dx, dy, size), 0, 1)
      const ms = Math.max(1, e.timeStamp - t.at)
      t.speed = t.speed * 0.4 + ((out - t.out) / ms) * 0.6
      t.out = out
      t.at = e.timeStamp
      hold(t.grab, out)
    },
    onTouchStart: (e: React.TouchEvent) => {
      const finger = e.touches[0]
      // A second finger: no longer a drag.
      if (now.current !== null) end(e.timeStamp, true)
      if (e.touches.length !== 1 || finger === undefined) return
      const { clientX: x, clientY: y } = finger
      now.current = { at: e.timeStamp, grab: null, out: 0, speed: 0, target: e.target, x, y }
    },
  }
}
