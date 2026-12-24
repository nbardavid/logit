import { type RefObject, useEffect, useRef, useState } from 'react'

import { follower, HEIGHT, slideOn } from '@/lib/motion'

/**
 * Keeps a pinned column at its bottom when it or its content changes size: a composer that
 * grows, a shorter window, a block that unfolds. `resized` runs when it isn't pinned, `settle`
 * takes it to its bottom when it is. Returns the disconnect.
 */
export function stickToBottom(
  scroller: { scrollTop: number; scrollHeight: number } & Element,
  content: Element,
  pinned: () => boolean,
  resized: () => void = () => {},
  Observer: typeof ResizeObserver = ResizeObserver,
  settle: () => void = () => {
    scroller.scrollTop = scroller.scrollHeight
  }
): () => void {
  const observer = new Observer(() => {
    if (pinned()) settle()
    else resized()
  })
  observer.observe(scroller)
  observer.observe(content)
  return () => observer.disconnect()
}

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

/**
 * Whether the column still follows after a scroll event. One that comes with a size change
 * (a shorter window, a taller composer, reflowed text) is the layout's, not the reader's: it
 * keeps a pinned column pinned, and the resize observer takes it back to the bottom.
 */
export function pinnedAfterScroll(
  was: boolean,
  before: { scrollHeight: number; clientHeight: number },
  el: Scrolled
): boolean {
  const resized = el.scrollHeight !== before.scrollHeight || el.clientHeight !== before.clientHeight
  if (was && resized) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < 48
}
