// The system's back (Android's gesture, a browser's button) closes what is on top: each open
// panel or sheet is one step in the history, the last one opened leaving first.
import { useEffect, useRef } from 'react'

const layers: (() => void)[] = []
/** Steps to take back once this turn is over: several layers may close together. */
let leaving = 0
/** Pops of our own making, still to come. */
let own = 0
let listening = false

function listen() {
  if (listening) return
  listening = true
  window.addEventListener('popstate', () => {
    if (own > 0) own -= 1
    else layers.pop()?.()
  })
}

function stepBack() {
  leaving += 1
  if (leaving > 1) return
  queueMicrotask(() => {
    own += 1
    history.go(-leaving)
    leaving = 0
  })
}

/** While `open`, back calls `close`. */
export function useBack(open: boolean, close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    listen()
    const layer = () => latest.current()
    layers.push(layer)
    history.pushState(null, '', location.pathname + location.search)
    return () => {
      const at = layers.indexOf(layer)
      // Closed by back itself: its step is already taken.
      if (at === -1) return
      layers.splice(at, 1)
      stepBack()
    }
  }, [open])
}
