import { useEffect, useLayoutEffect, useRef } from 'react'

import { cn } from '@/lib/utils'

import { frameAt, litDots, type Loader, LOADERS, stillFrame } from './loaders'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * One timer per frame rate for every loader on screen, rather than one each: a sidebar of
 * working rows wakes the window once per frame. Nothing is drawn while the window is hidden.
 */
const clocks = new Map<number, { draws: Set<() => void>; timer: number }>()
function onTick(interval: number, draw: () => void): () => void {
  let clock = clocks.get(interval)
  if (!clock) {
    const draws = new Set<() => void>()
    const timer = window.setInterval(() => {
      if (document.hidden) return
      for (const d of draws) d()
    }, interval)
    clock = { draws, timer }
    clocks.set(interval, clock)
  }
  const { draws, timer } = clock
  draws.add(draw)
  return () => {
    draws.delete(draw)
    if (draws.size > 0) return
    clearInterval(timer)
    clocks.delete(interval)
  }
}

/**
 * A braille loader. It writes its frames straight into the DOM, so a list of them costs
 * no React renders; with reduced motion it holds one frame.
 */
export function BrailleSpinner({ className, loader }: { loader: Loader; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const draw = () => {
      el.textContent = frameAt(loader, Date.now())
    }
    draw()
    if (reducedMotion()) return
    return onTick(LOADERS[loader].interval, draw)
  }, [loader])
  return (
    <span
      ref={ref}
      aria-hidden
      className={cn('flex-none font-mono leading-none whitespace-pre select-none', className)}
    >
      {LOADERS[loader].frames[0]}
    </span>
  )
}

/** A dot's pitch and its diameter, in px: 2px dots, 1px apart. */
const PITCH = 3
const SIZE = 2

/**
 * A braille loader drawn as dots rather than as a font's glyph: centred on the pixel, the
 * same box on every frame, only the lit dots shown, in the text colour. 4 rows of dots
 * (11px) by 2 per glyph. Like the spinner, it sets the dots' visibility straight in the DOM.
 */
export function BrailleDots({ className, loader }: { loader: Loader; className?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const columns = (LOADERS[loader].frames[0] ?? '').length * 2
  useLayoutEffect(() => {
    const dots = [...(ref.current?.children ?? [])]
    let drawn: string | null = null
    const show = (frame: string) => {
      if (frame === drawn) return
      drawn = frame
      const lit = new Set(litDots(frame).map(([row, col]) => row * columns + col))
      for (const [i, dot] of dots.entries())
        dot.setAttribute('visibility', lit.has(i) ? 'visible' : 'hidden')
    }
    if (reducedMotion()) {
      show(stillFrame(loader))
      return
    }
    const draw = () => show(frameAt(loader, Date.now()))
    draw()
    return onTick(LOADERS[loader].interval, draw)
  }, [loader, columns])
  const width = columns * PITCH - (PITCH - SIZE)
  const height = 4 * PITCH - (PITCH - SIZE)
  return (
    <svg
      ref={ref}
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn('flex-none fill-current', className)}
    >
      {Array.from({ length: 4 * columns }, (_, i) => (
        <circle
          key={i}
          cx={(i % columns) * PITCH + SIZE / 2}
          cy={Math.floor(i / columns) * PITCH + SIZE / 2}
          r={SIZE / 2}
          visibility="hidden"
        />
      ))}
    </svg>
  )
}
