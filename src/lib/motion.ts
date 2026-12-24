// One thing stays one thing (DESIGN.md › Motion). What changes place travels there; what opens
// grows out of what opened it; what is added is made room for. All of it is measured after the
// layout has moved and played with a transform back from where things were, so a click never
// waits, a movement turned back midway goes on from where it is, and nothing is left behind.
import { type RefObject, useLayoutEffect, useRef } from 'react'

import { GLIDE, spring } from './spring'

export { GLIDE }
/** The same, for what crosses a good part of the window: an image enlarged, a prompt sent. */
export const TRAVEL = spring(0.2, 1)
/** The selection, many times a minute: there before it is looked for. */
const PILL = spring(0.12, 1)

export const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** A box on screen, with the corner it is drawn with. */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export const boxOf = (el: Element): Box => {
  const { height, left, top, width } = el.getBoundingClientRect()
  return { height, left, top, width }
}

/** Slides an element back from `x`, `y` px away to where it is. */
export function slideFrom(el: Element, x: number, y: number, run = GLIDE) {
  if (still() || (Math.abs(x) < 0.5 && Math.abs(y) < 0.5)) return
  return el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], run)
}

// ── What leaves one place and turns up in another ──────────────────────────────────────────

/** How long after it left something may still turn up as the same thing. */
const SOON_MS = 1200
interface Leaving {
  at: number
  box: Box
  /** The thing itself, held where it was until it has somewhere to go. */
  held: HTMLElement | null
}
const left = new Map<string, Leaving>()

/** Laid over the window at a box, out of reach: what is seen on the way. */
function float(copy: HTMLElement, box: Box) {
  copy.inert = true
  copy.ariaHidden = 'true'
  copy.dataset.flight = ''
  Object.assign(copy.style, {
    left: `${box.left}px`,
    margin: '0',
    pointerEvents: 'none',
    position: 'fixed',
    top: `${box.top}px`,
    width: `${box.width}px`,
    zIndex: '60',
  })
  document.body.append(copy)
}

/** Words that pass over others: on their own ground, off the page. */
export const LIFTED = {
  backgroundColor: 'var(--background)',
  borderRadius: '4px',
  boxShadow: '0 0 0 5px var(--background), var(--shadow-composer)',
}
const FLAT = { backgroundColor: 'transparent', boxShadow: '0 0 0 0 transparent' }

/** Set down again, on the way to its place. */
export const setDown = (copy: HTMLElement) =>
  copy.animate([{ ...LIFTED }, { ...LIFTED, offset: 0.45 }, FLAT], {
    duration: TRAVEL.duration,
  })

/** The words of a field leave it: what stands in it next (its placeholder) fades in after. */
export function leaveField(name: string, field: HTMLElement | null) {
  left.delete(name)
  if (field === null || still()) return
  const box = boxOf(field)
  const style = getComputedStyle(field)
  box.left += Number.parseFloat(style.paddingLeft)
  box.top += Number.parseFloat(style.paddingTop)
  left.set(name, { at: performance.now(), box, held: null })
  field.animate([{ opacity: 0 }, { offset: 0.4, opacity: 0 }, { opacity: 1 }], { duration: 200 })
}

/** A line of words leaves what is about to go: it stays in sight until it has its new place. */
export function leaveWords(name: string, el: Element | undefined) {
  left.get(name)?.held?.remove()
  left.delete(name)
  if (!(el instanceof HTMLElement) || still()) return
  const held = el.cloneNode(true) as HTMLElement
  const box = boxOf(el)
  const { color, font } = getComputedStyle(el)
  Object.assign(held.style, { color, font, whiteSpace: 'nowrap', ...LIFTED })
  float(held, box)
  held.style.width = 'max-content'
  left.set(name, { at: performance.now(), box, held })
  setTimeout(() => left.get(name)?.held === held && leaveWords(name, undefined), SOON_MS)
}

/** Whether `name` is on its way: what is drawn now under that name is it. */
export function onItsWay(name: string): boolean {
  const from = left.get(name)
  return from !== undefined && performance.now() - from.at < SOON_MS
}

/** Where `name` left from, once: it has turned up. */
export function arrived(name: string): Box | null {
  const from = onItsWay(name) ? left.get(name) : undefined
  from?.held?.remove()
  left.delete(name)
  return from?.box ?? null
}

/**
 * Carries `copy` over the window from one box to `el`'s place, which stays hidden until then and
 * is followed there if the page moves meanwhile. `el` is in the page all along: read, selected
 * and clicked as usual.
 */
export function carry(copy: HTMLElement, from: { left: number; top: number }, el: HTMLElement) {
  const home = boxOf(el)
  float(copy, home)
  const hidden = el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: TRAVEL.duration + 50 })
  const run = copy.animate(
    [
      { transform: `translate(${from.left - home.left}px, ${from.top - home.top}px)` },
      { transform: 'none' },
    ],
    TRAVEL
  )
  let frame = 0
  const follow = () => {
    const now = boxOf(el)
    copy.style.translate = `${now.left - home.left}px ${now.top - home.top}px`
    frame = requestAnimationFrame(follow)
  }
  frame = requestAnimationFrame(follow)
  const done = () => {
    cancelAnimationFrame(frame)
    copy.remove()
    hidden.cancel()
  }
  run.addEventListener('finish', done)
  run.addEventListener('cancel', done)
  return run
}

// ── The selection: one fill, that slides to what is picked ─────────────────────────────────

const AWAY = 'pillAway'

/**
 * In `list`, the row or tab marked `data-pill` wears a fill. When `on` changes, that one fill
 * slides from the last to the next, under the words; at rest each row wears its own. `list` must
 * be positioned, and its rows too, so the fill passes over the ground and under them.
 */
export function usePill(list: RefObject<HTMLElement | null>, on: unknown) {
  const worn = useRef<{ el: HTMLElement; on: unknown } | null>(null)
  const sliding = useRef<{ end: () => void; ghost: HTMLElement } | null>(null)
  useLayoutEffect(() => {
    const root = list.current
    const el = root?.querySelector<HTMLElement>('[data-pill]') ?? null
    const was = worn.current
    worn.current = el === null ? null : { el, on }
    if (!root || !el || !was || Object.is(was.on, on) || was.el === el || still()) return
    // Still sliding, it goes on from where it is.
    const from = sliding.current ? boxOf(sliding.current.ghost) : boxOf(was.el)
    sliding.current?.end()
    if (from.width === 0 || !root.contains(was.el)) return
    const [to, base] = [boxOf(el), boxOf(root)]
    // As it is at rest, not midway to it.
    el.style.transition = 'none'
    const { backgroundColor, borderRadius, boxShadow } = getComputedStyle(el)
    const ghost = document.createElement('span')
    ghost.ariaHidden = 'true'
    ghost.dataset.effect = ''
    const place = (box: Box) => ({
      height: `${box.height}px`,
      transform: `translate(${box.left - base.left + root.scrollLeft - root.clientLeft}px, ${box.top - base.top + root.scrollTop - root.clientTop}px)`,
      width: `${box.width}px`,
    })
    Object.assign(ghost.style, {
      backgroundColor,
      borderRadius,
      boxShadow,
      left: '0',
      pointerEvents: 'none',
      position: 'absolute',
      top: '0',
      ...place(to),
    })
    const rows = [was.el, el]
    for (const row of rows) row.dataset[AWAY] = ''
    el.style.transition = ''
    root.prepend(ghost)
    const run = ghost.animate([place(from), place(to)], PILL)
    const end = () => {
      if (sliding.current?.ghost !== ghost) return
      sliding.current = null
      for (const row of rows) delete row.dataset[AWAY]
      ghost.remove()
      run.cancel()
    }
    sliding.current = { end, ghost }
    run.addEventListener('finish', end)
  }, [list, on])
}

// ── What opens grows out of what opened it ─────────────────────────────────────────────────

let pressed: { at: number; el: Element | null; x: number; y: number } | null = null
globalThis.window?.addEventListener(
  'pointerdown',
  (e) => {
    const el = e.target instanceof Element ? e.target : null
    pressed = { at: performance.now(), el, x: e.clientX, y: e.clientY }
  },
  { capture: true, passive: true }
)
const justPressed = () =>
  pressed !== null && performance.now() - pressed.at < 700 ? pressed : null

/** A dialog's `transform-origin` as it mounts: what was just pressed; by keyboard, its middle. */
export function comeFrom(el: HTMLElement | null) {
  const from = justPressed()
  if (el === null || from === null) return
  // It may be drawn small already: only its middle is where it will be.
  const box = el.getBoundingClientRect()
  const x = from.x - (box.left + box.width / 2) + el.offsetWidth / 2
  const y = from.y - (box.top + box.height / 2) + el.offsetHeight / 2
  el.style.transformOrigin = `${x}px ${y}px`
}

/** The small picture that was just pressed, or that has the keyboard: the one to enlarge. */
export function pickedPicture(): HTMLImageElement | HTMLVideoElement | null {
  const button = (justPressed()?.el ?? document.activeElement)?.closest('button')
  return button?.querySelector<HTMLImageElement | HTMLVideoElement>('img, video') ?? null
}

/** A picture's own size, once it is known. */
const sizeOf = (el: HTMLImageElement | HTMLVideoElement) =>
  el instanceof HTMLVideoElement
    ? { height: el.videoHeight, width: el.videoWidth }
    : { height: el.naturalHeight, width: el.naturalWidth }

/** Where a picture of that size is drawn, whole and never larger than itself, in a box. */
export function fitted(size: { width: number; height: number }, room: Box): Box {
  const by = Math.min(1, room.width / size.width, room.height / size.height)
  const width = size.width * by
  const height = size.height * by
  return {
    height,
    left: room.left + (room.width - width) / 2,
    top: room.top + (room.height - height) / 2,
    width,
  }
}

/**
 * The same picture, between its tile and its large place: one frame that grows (or goes back),
 * uncropping on the way. `hide` is what stands at the end, unseen until it is there.
 */
export function growPicture(
  tile: HTMLImageElement | HTMLVideoElement,
  room: Box,
  back: boolean,
  hide: HTMLElement | null
) {
  const size = sizeOf(tile)
  if (still() || size.width === 0 || !tile.isConnected) return
  const small = boxOf(tile)
  if (small.width === 0) return
  const large = fitted(size, room)
  const copy = document.createElement('canvas')
  // Never more pixels than it is shown with.
  const by = Math.min(1, (large.width * devicePixelRatio) / size.width)
  copy.width = Math.round(size.width * by)
  copy.height = Math.round(size.height * by)
  copy.getContext('2d')?.drawImage(tile, 0, 0, copy.width, copy.height)
  copy.ariaHidden = 'true'
  copy.dataset.flight = ''
  const place = (box: Box, radius: number) => ({
    borderRadius: `${radius}px`,
    height: `${box.height}px`,
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
  })
  const ends = [place(small, 6), place(large, 8)]
  if (back) ends.reverse()
  Object.assign(copy.style, {
    objectFit: 'cover',
    objectPosition: getComputedStyle(tile).objectPosition,
    pointerEvents: 'none',
    position: 'fixed',
    zIndex: '60',
    ...ends[1],
  })
  document.body.append(copy)
  const speed = back ? GLIDE : TRAVEL
  const unseen = [hide, tile].map((el) =>
    el?.animate([{ opacity: 0 }, { opacity: 0 }], { duration: speed.duration })
  )
  const run = copy.animate(ends, speed)
  const done = () => {
    copy.remove()
    for (const a of unseen) a?.cancel()
  }
  run.addEventListener('finish', done)
  run.addEventListener('cancel', done)
}
