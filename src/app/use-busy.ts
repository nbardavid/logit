// What the user's hands are doing, so nothing opens or changes beside the chat meanwhile. Only
// the changes are told: a key typed redraws nothing.
import { useEffect, useState } from 'react'

import type { Busy } from './beside'

/** How long after the last key, and the last click or scroll, they are done. */
const KEYS_MS = 3000
const HANDS_MS = 1500
/** A selection left there stops counting after this. */
const SELECTED_MS = 8000

/** Marks the right panel, for what happens in it. */
export const PANEL = '[data-beside]'
/** On a chat scrolled up from its last line: the user is reading back. */
export const READING = '[data-reading-back]'

const MODIFIERS = new Set(['Shift', 'Meta', 'Control', 'Alt', 'CapsLock'])
const isField = (el: Element | null) =>
  el?.matches('input, textarea, canvas, [contenteditable=""], [contenteditable=true]') === true

const areaOf = (target: EventTarget | null): Exclude<Busy, 'no'> =>
  target instanceof Element && target.closest(PANEL) !== null ? 'panel' : 'chat'

export function useBusy(): Busy {
  const [busy, setBusy] = useState<Busy>('no')
  useEffect(() => {
    const until = { chat: 0, panel: 0 }
    let held: Exclude<Busy, 'no'> | null = null
    let selected = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const look = () => {
      clearTimeout(timer)
      const now = Date.now()
      const focus = document.activeElement
      const inPanel = isField(focus) && areaOf(focus) === 'panel'
      const selecting = selected > now && document.getSelection()?.isCollapsed === false
      const reading = document.querySelector(READING) !== null
      let next: Busy = 'no'
      if (held === 'chat' || until.chat > now || selecting || reading) next = 'chat'
      if (held === 'panel' || until.panel > now || inPanel) next = 'panel'
      setBusy(next)
      const ends = [until.chat, until.panel, selecting ? selected : 0].filter((t) => t > now)
      if (ends.length > 0) timer = setTimeout(look, Math.min(...ends) - now + 10)
    }
    const keep = (area: Exclude<Busy, 'no'>, ms: number) => {
      until[area] = Math.max(until[area], Date.now() + ms)
      look()
    }

    const onKey = (e: KeyboardEvent) => {
      if (MODIFIERS.has(e.key) || e.metaKey || e.ctrlKey) return
      const area = areaOf(e.target)
      // Enter sends: they are done writing.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && area === 'chat') {
        until.chat = 0
        look()
      } else keep(area, KEYS_MS)
    }
    const onDown = (e: PointerEvent) => {
      held = areaOf(e.target)
      look()
    }
    const onUp = () => {
      if (held === null) return
      const area = held
      held = null
      keep(area, area === 'panel' ? KEYS_MS : HANDS_MS)
    }
    const onWheel = (e: WheelEvent) => keep(areaOf(e.target), HANDS_MS)
    const onSelect = () => {
      if (document.getSelection()?.isCollapsed !== false) return
      selected = Date.now() + SELECTED_MS
      look()
    }
    // The chat says it is scrolled up once it has drawn it.
    let scrolled: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      scrolled ??= setTimeout(() => {
        scrolled = undefined
        look()
      }, 120)
    }
    const passive = { capture: true, passive: true }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('blur', onUp)
    window.addEventListener('wheel', onWheel, passive)
    window.addEventListener('scroll', onScroll, passive)
    window.addEventListener('focusin', look)
    window.addEventListener('focusout', onScroll)
    document.addEventListener('selectionchange', onSelect)
    return () => {
      clearTimeout(timer)
      clearTimeout(scrolled)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('blur', onUp)
      window.removeEventListener('wheel', onWheel, passive)
      window.removeEventListener('scroll', onScroll, passive)
      window.removeEventListener('focusin', look)
      window.removeEventListener('focusout', onScroll)
      document.removeEventListener('selectionchange', onSelect)
    }
  }, [])
  return busy
}
