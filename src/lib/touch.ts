import { useRef } from 'react'

/** The window is held, not pointed at: no hover, no keyboard at hand (the phone). */
export const isTouch = () => typeof matchMedia === 'function' && matchMedia('(hover: none)').matches

/** A finger moves this far before it is a swipe, not a tap. */
const SLOP = 8
/** Let go past this, the swipe does what it says; short of it, everything goes back. */
const FAR = 56

const SWIPE_OWN = 'textarea, input, video, [aria-valuenow]'

/** Where a swipe goes, once its direction is clear: sideways, down, or nowhere. */
export function swipeAxis(dx: number, dy: number): 'x' | 'down' | null {
  if (Math.abs(dx) > Math.abs(dy)) return 'x'
  return dy > 0 ? 'down' : null
}

/**
 * The touch handlers of a picture shown alone: it follows the finger sideways to its neighbour
 * (`side`: 1 the next, -1 the one before; false when there is none, and it only leans), or down
 * to close. `moved` is the element that follows.
 */
export function useSwipe({
  down,
  moved,
  off,
  side,
}: {
  moved: () => HTMLElement | null
  /** Goes there; false when nothing is on that side. `dry` only asks. */
  side: (by: 1 | -1, dry: boolean) => boolean
  down: () => void
  off: boolean
}) {
  const now = useRef<{ x: number; y: number; axis: 'x' | 'down' | null } | null>(null)
  const back = (el: HTMLElement | null, from: Keyframe) => {
    if (el === null) return
    el.style.translate = ''
    el.style.opacity = ''
    el.animate([from, { opacity: 1, translate: '0 0' }], { duration: 200, easing: 'ease-out' })
  }
  const end = (e: React.TouchEvent, cancelled: boolean) => {
    const t = now.current
    now.current = null
    if (t === null || t.axis === null) return
    const el = moved()
    const finger = e.changedTouches[0]
    const dx = (finger?.clientX ?? t.x) - t.x
    const dy = (finger?.clientY ?? t.y) - t.y
    const held = { opacity: el?.style.opacity ?? '1', translate: el?.style.translate ?? '0 0' }
    if (!cancelled && t.axis === 'down' && dy > FAR) {
      down()
      back(el, held)
      return
    }
    const by = dx < 0 ? 1 : -1
    // The next one comes in from the side the finger pulled it from.
    if (!cancelled && t.axis === 'x' && Math.abs(dx) > FAR && side(by, false))
      back(el, { opacity: 0, translate: `${by * FAR}px 0` })
    else back(el, held)
  }
  return {
    onTouchCancel: (e: React.TouchEvent) => end(e, true),
    onTouchEnd: (e: React.TouchEvent) => end(e, false),
    onTouchMove: (e: React.TouchEvent) => {
      const t = now.current
      const finger = e.touches[0]
      const el = moved()
      if (t === null || finger === undefined || el === null) return
      const dx = finger.clientX - t.x
      const dy = finger.clientY - t.y
      if (t.axis === null) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return
        t.axis = swipeAxis(dx, dy)
        if (t.axis === null) {
          now.current = null
          return
        }
      }
      if (t.axis === 'x') el.style.translate = `${side(dx < 0 ? 1 : -1, true) ? dx : dx / 4}px 0`
      else {
        el.style.translate = `0 ${Math.max(0, dy)}px`
        el.style.opacity = String(Math.max(0.4, 1 - Math.max(0, dy) / 400))
      }
    },
    onTouchStart: (e: React.TouchEvent) => {
      const finger = e.touches[0]
      if (now.current !== null) end(e, true)
      const own = e.target instanceof Element && e.target.closest(SWIPE_OWN) !== null
      if (off || own || e.touches.length !== 1 || finger === undefined) return
      now.current = { axis: null, x: finger.clientX, y: finger.clientY }
    },
  }
}
