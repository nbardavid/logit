import { useCallback, useEffect, useState } from 'react'

export interface Layout {
  sideOpen: boolean
  /** Null until the sidebar is dragged: it then follows the window (`SIDE_WIDTH`). */
  sideWidth: number | null
  /** Null until the panel is dragged: it then follows the window (`GIT_WIDTH`). */
  gitWidth: number | null
  /** The panel's width while it shows the task page or a published page; null gives it what the
   * chat's column leaves (`splitWidth`). */
  splitWidth: number | null
}

const KEY = 'logit.layout'
const DEFAULTS: Layout = {
  gitWidth: null,
  sideOpen: true,
  sideWidth: null,
  splitWidth: null,
}
export const LIMITS = {
  git: [220, 520],
  side: [220, 420],
  split: [340, 1400],
} as const
/** The panels' widths until dragged: a share of the window, within reason. */
export const SIDE_WIDTH = 'clamp(220px, 18vw, 260px)'
export const GIT_WIDTH = 'clamp(280px, 24vw, 420px)'
const between = (min: number, share: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(window.innerWidth * share)))
/** The same in pixels, for the splitters to say. */
export const sideWidthNow = () => between(220, 0.18, 260)
export const gitWidthNow = () => between(280, 0.24, 420)
/**
 * A page's width until dragged: 40% of the area right of the sidebar (`side` px, its hairline
 * included), at most 560px, and no more than the chat's column leaves (728px and the three gaps)
 * while that is 400px or more: the panel coming or going then wraps no line of the chat's text
 * again. As CSS and in px.
 */
export const SPLIT_SHARE = 0.4
export const SPLIT_MAX = 560
const SPLIT_ROOM = 400
const COLUMN = 728
const GAP = 10
export const splitWidth = (side: string) =>
  `clamp(${LIMITS.split[0]}px, min((100vw - ${side}) * ${SPLIT_SHARE}, max(${SPLIT_ROOM}px, 100vw - ${side} - ${COLUMN}px - 3 * var(--gap))), ${SPLIT_MAX}px)`
export const splitWidthNow = (side: number, windowWidth = window.innerWidth) => {
  const area = windowWidth - side
  const wanted = Math.min(area * SPLIT_SHARE, Math.max(SPLIT_ROOM, area - COLUMN - 3 * GAP))
  return Math.min(SPLIT_MAX, Math.max(LIMITS.split[0], Math.round(wanted)))
}
/** What earlier versions saved as the default widths: a width equal to one was never dragged. */
const OLD_GIT_DEFAULT = 280
const OLD_SIDE_DEFAULTS = new Set([232, 260])

function load(): Layout {
  // A per-window convenience: storage may be empty or refused, the defaults then hold.
  try {
    const raw = localStorage.getItem(KEY)
    const stored =
      raw === null ? DEFAULTS : { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Layout>) }
    // Limits move between versions: a width saved under older ones is brought back inside.
    const clamp = (v: number, [min, max]: readonly [number, number]) =>
      Math.min(max, Math.max(min, v))
    return {
      ...stored,
      gitWidth:
        stored.gitWidth === null || stored.gitWidth === OLD_GIT_DEFAULT
          ? null
          : clamp(stored.gitWidth, LIMITS.git),
      sideWidth:
        stored.sideWidth === null || OLD_SIDE_DEFAULTS.has(stored.sideWidth)
          ? null
          : clamp(stored.sideWidth, LIMITS.side),
      splitWidth: stored.splitWidth === null ? null : clamp(stored.splitWidth, LIMITS.split),
    }
  } catch {
    return DEFAULTS
  }
}

/** Panel sizes and visibility, remembered across launches. */
export function useLayout() {
  const [layout, setLayout] = useState(load)
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(layout))
    } catch {
      // nothing to do: the next launch starts from the defaults
    }
  }, [layout])
  const update = useCallback((patch: Partial<Layout>) => setLayout((l) => ({ ...l, ...patch })), [])
  return { layout, update }
}
