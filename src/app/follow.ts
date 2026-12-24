import { type RefObject, useEffect, useRef, useState } from 'react'

import { follower, HEIGHT, slideOn } from '@/lib/motion'

/** Whether something in it is sliding its own height (a `Collapse`, `Peek`): it needs no help. */
const unfolding = (el: HTMLElement | null) =>
  el
    ?.getAnimations({ subtree: true })
    .some((a) =>
      a instanceof CSSTransition
        ? a.transitionProperty === 'height' || a.transitionProperty === 'grid-template-rows'
        : a.id === HEIGHT
    ) ?? false

/**
 * Takes a pinned column to its bottom, and has what was on screen glide there rather than jump:
 * a line written, a block that lands, the working line that comes and goes, a composer that grows.
 * The window or the column resized moves it at once, with what the hand moves.
 */
export function useFollow(
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>
) {
  const [tails] = useState(() => () => [
    ...(content.current?.querySelectorAll<HTMLElement>(':scope > [data-tail]') ?? []),
  ])
  // The working line stands at the end: what is written over it pushes the rest, not it.
  const [glide] = useState(() => follower(() => content.current, tails))
  // Where each stood in the window: a chat too short to scroll, or a composer that grows, moves
  // them too, and they slide.
  const stood = useRef(new Map<HTMLElement, number>())
  const last = useRef<{ top: number; width: number; window: number } | null>(null)
  // When something in it was last seen sliding its own height: its last step comes just after.
  const slid = useRef(-Infinity)
  useEffect(() => glide.stop, [glide])
  return {
    /** Where the reader, or the page, has scrolled to. */
    at: (top: number) => {
      if (last.current) last.current.top = top
    },
    /**
     * How it gets there: `glide`, what a commit put there or took away; `still`, a chat drawn for
     * the first time; `along`, a size seen changing, which may be sliding by itself already.
     */
    toBottom: (how: 'along' | 'glide' | 'still') => {
      const el = scroller.current
      if (!el) return
      const was = last.current
      // Shorter, it was brought back to its end already: it left from where it stood before.
      const from = was === null ? 0 : Math.max(was.top, el.scrollTop)
      el.scrollTop = el.scrollHeight
      const now = { top: el.scrollTop, width: el.clientWidth, window: window.innerHeight }
      last.current = now
      const before = stood.current
      stood.current = new Map(tails().map((t) => [t, t.offsetTop - now.top]))
      if (was === null || how === 'still' || was.width !== now.width || was.window !== now.window)
        return glide.stop()
      if (unfolding(content.current)) slid.current = performance.now()
      if (how === 'along' && performance.now() - slid.current <= 50) return
      glide.push(now.top - from, el.clientHeight)
      for (const [t, at] of stood.current) slideOn(t, 0, (before.get(t) ?? at) - at)
    },
  }
}

interface Scrolled {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/** Whether the column is held at its bottom, and where it was last known to be. */
export interface Hold {
  pinned: boolean
  top: number
}

/**
 * Takes in where the column is now. Up, short of its bottom, it lets go at once when the reader's
 * `hand` moved it, even mid-answer; otherwise the layout did (a line that leaves as another comes).
 * Back down near the bottom, it holds again.
 */
export function readScroll(hold: Hold, el: Scrolled, hand: boolean) {
  const bottom = el.scrollHeight - el.clientHeight
  // macOS bounces past the bottom: that is still the bottom.
  const top = Math.min(el.scrollTop, bottom)
  if (bottom - top <= 1) hold.pinned = true
  else if (top < hold.top && hand) hold.pinned = false
  else if (top > hold.top && bottom - top < 48) hold.pinned = true
  hold.top = top
}

/**
 * Takes a held column to its bottom with `settle`, unless the reader just moved up. Whether it
 * did.
 */
export function holdBottom(hold: Hold, el: Scrolled, hand: boolean, settle: () => void): boolean {
  readScroll(hold, el, hand)
  if (!hold.pinned) return false
  settle()
  hold.top = el.scrollTop
  return true
}

/** How long a turn of the wheel, or a key, goes on moving the column (ms). */
const HAND_MS = 300
const KEYS_UP = new Set(['ArrowUp', 'Home', 'PageUp'])

/** Whether the reader's hand is moving the column up: the wheel, a key, a drag held in it. */
export function useHand(scroller: RefObject<HTMLElement | null>): () => boolean {
  const last = useRef(-Infinity)
  const held = useRef(false)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const off = new AbortController()
    const how = { capture: true, passive: true, signal: off.signal }
    const now = () => {
      last.current = performance.now()
    }
    const release = () => {
      held.current = false
    }
    el.addEventListener('wheel', (e) => e.deltaY < 0 && now(), how)
    el.addEventListener('pointerdown', () => (held.current = true), how)
    window.addEventListener('pointerup', release, how)
    window.addEventListener('pointercancel', release, how)
    window.addEventListener('blur', release, how)
    window.addEventListener('keydown', (e) => KEYS_UP.has(e.key) && now(), how)
    return () => off.abort()
  }, [scroller])
  const [moving] = useState(() => () => held.current || performance.now() - last.current < HAND_MS)
  return moving
}
