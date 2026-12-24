// The user points at an element of a page of this Mac, for the agent: ⌘ held over the page, or
// the bar's button for one click. The page draws the ring and says what was taken
// (src-tauri/src/page/grab.js); it gets neither the pointer nor the click meanwhile.
import { listen } from '@tauri-apps/api/event'
import { type MouseEvent, useEffect, useRef, useState } from 'react'

import type { PageInput } from './use-chrome-page'

import { type Grab, grabOf } from '../chat/grab'

/** ⌘ held this long without moving rings what is under the pointer: a shortcut never does. */
const HOLD = 180
/** How long the page has to say what was taken. */
const ANSWER = 4000

export interface Grabbing {
  /** The bar's button is on: the next click takes. */
  armed: boolean
  onArmed: (armed: boolean) => void
  onGrab: (grab: Grab) => void
}

interface Spot {
  x: number
  y: number
}

export function useGrab(
  id: string,
  spot: (e: { clientX: number; clientY: number }) => Spot | null,
  send: (input: PageInput) => void,
  { armed, onArmed, onGrab }: Grabbing
) {
  /** The ring is on, for the cursor. */
  const [on, setOn] = useState(false)
  const now = useRef({
    /** Where the pointer is over the page. */
    at: null as Spot | null,
    /** Taken, its release still to come: the page gets neither. */
    pressed: false,
    /** The ring is on: read in the same breath as it changes, a click never waits a render. */
    ringed: false,
    /** ⌘ went with another key: a shortcut, not a ring, until it is let go. */
    spent: false,
    /** Until when an answer of the page is one we asked for. */
    until: 0,
  })

  const ring = (to: boolean) => {
    now.current.ringed = to
    setOn(to)
  }
  const over = (at: Spot) => {
    ring(true)
    send({ ...at, event: 'over', kind: 'grab' })
  }
  const off = () => {
    if (!now.current.ringed) return
    ring(false)
    send({ event: 'off', kind: 'grab', x: 0, y: 0 })
  }
  const latest = useRef({ armed, off, onArmed, onGrab, over })
  useEffect(() => {
    latest.current = { armed, off, onArmed, onGrab, over }
  })

  useEffect(() => {
    const heard = listen<{ id: string; hint: { grab?: unknown } }>(
      'browser-hint',
      ({ payload }) => {
        // The page's own scripts could say it too: only what was just asked for counts.
        if (payload.id !== id || payload.hint.grab === undefined) return
        if (Date.now() > now.current.until) return
        const grab = grabOf(payload.hint.grab)
        if (grab) latest.current.onGrab(grab)
      }
    )
    return () => void heard.then((stop) => stop())
  }, [id])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const down = (e: KeyboardEvent) => {
      clearTimeout(timer)
      if (e.key === 'Escape' && latest.current.armed) {
        e.preventDefault()
        e.stopImmediatePropagation()
        latest.current.onArmed(false)
        latest.current.off()
      } else if (e.key === 'Meta') {
        timer = setTimeout(() => {
          if (now.current.at) latest.current.over(now.current.at)
        }, HOLD)
      } else if (e.metaKey) {
        now.current.spent = true
        if (!latest.current.armed) latest.current.off()
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Meta') return
      clearTimeout(timer)
      now.current.spent = false
      if (!latest.current.armed) latest.current.off()
    }
    const blur = () => {
      clearTimeout(timer)
      now.current.spent = false
      latest.current.off()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const pointing = (e: MouseEvent) => armed || (e.metaKey && !now.current.spent)
  return {
    leave: () => {
      now.current.at = null
      off()
    },
    /** Each says whether the pointer was ours: the page then hears nothing of it. */
    move: (e: MouseEvent) => {
      const at = spot(e)
      now.current.at = at
      if (now.current.pressed) return true
      if (at && e.buttons === 0 && pointing(e)) {
        over(at)
        return true
      }
      off()
      return false
    },
    on,
    press: (e: MouseEvent) => {
      const at = spot(e)
      if (!at || e.button !== 0 || !pointing(e)) return false
      now.current.pressed = true
      now.current.until = Date.now() + ANSWER
      ring(true)
      send({ ...at, event: 'take', kind: 'grab' })
      if (armed) onArmed(false)
      return true
    },
    release: (e: MouseEvent) => {
      if (!now.current.pressed) return false
      now.current.pressed = false
      // ⌘ still held, the next one can be taken.
      if (!e.metaKey) off()
      return true
    },
  }
}
