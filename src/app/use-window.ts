// A long chat is built from its end: the last exchanges first, older ones a page at a time as
// the reader scrolls up to them. What is on screen never moves when a page comes in above it.
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** Exchanges a chat opens on: about what a screen shows, so it is there on the click. */
export const FIRST = 4
/** Exchanges added per page: few enough that a page coming in never holds a frame. */
export const PAGE = 6

/**
 * The first exchange shown. `start` is fixed once the chat has exchanges (null before): new
 * exchanges extend the window at the end, never push the top out from under the reader.
 */
export function firstShown(start: number | null, count: number): number {
  return Math.min(start ?? Math.max(0, count - FIRST), count)
}

/** How many exchanges came in above `top`, the first one until now. */
export const joinedAbove = (keys: readonly string[], top: string) => Math.max(0, keys.indexOf(top))

/** The page before `first`: where the window starts once it comes in. */
export const earlier = (first: number) => Math.max(0, first - PAGE)

/**
 * Which exchanges to build, of `count`: from the returned index to the end. `sentinel` goes
 * above the first one; as it nears the screen, the page before it comes in, and the scroller
 * keeps what was on screen where it was (the scroller turns the browser's own anchoring off: both at once would move it twice).
 */
export function useWindow(
  scroller: RefObject<HTMLElement | null>,
  count: number,
  /** Where a chat coming back was left: its window starts there again. */
  from?: number,
  /** The exchanges' keys: when older ones join at the top, the window stays on its own. */
  keys: readonly string[] = []
) {
  const [start, setStart] = useState<number | null>(() =>
    from === undefined ? null : Math.min(from, count)
  )
  const [top, setTop] = useState(keys[0])
  if (keys[0] !== top) {
    setTop(keys[0])
    const joined = top === undefined ? 0 : joinedAbove(keys, top)
    if (start !== null && joined > 0) setStart(start + joined)
  }
  const first = firstShown(start, count)
  const sentinel = useRef<HTMLDivElement>(null)
  const before = useRef<number | null>(null)

  useLayoutEffect(() => {
    if (start === null && count > 0) setStart(Math.max(0, count - FIRST))
  }, [start, count])

  // Short exchanges that leave the screen part empty: the page before them, before it paints.
  useLayoutEffect(() => {
    const root = scroller.current
    if (!root || count === 0 || first === 0 || root.scrollHeight > root.clientHeight) return
    before.current = root.scrollHeight
    setStart(earlier(first))
  }, [scroller, count, first])

  useEffect(() => {
    const root = scroller.current
    const mark = sentinel.current
    if (!root || !mark || first === 0) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting !== true) return
        before.current = root.scrollHeight
        setStart(earlier(first))
      },
      { root, rootMargin: '1600px 0px 0px 0px' }
    )
    observer.observe(mark)
    return () => observer.disconnect()
  }, [scroller, first])

  // The page came in above: the scroller moves down by its height, so nothing on screen moves.
  useLayoutEffect(() => {
    const root = scroller.current
    if (!root || before.current === null) return
    root.scrollTop += root.scrollHeight - before.current
    before.current = null
  }, [scroller, first])

  return { first, sentinel }
}
