import { type ReactNode, useLayoutEffect, useRef } from 'react'

import { HEIGHT, still } from '@/lib/motion'
import { cn } from '@/lib/utils'

/**
 * What folds: its height slides and it fades, so nothing under it jumps; shut, it is inert.
 * 160ms, or 200ms with no give (`glide`) for something that comes and goes by itself.
 * `inner` lays out what is inside.
 */
export function Collapse({
  children,
  className,
  glide = false,
  inner,
  open,
  ...props
}: React.ComponentProps<'div'> & { open: boolean; glide?: boolean; inner?: string }) {
  return (
    <div
      data-slot="collapse"
      className={cn(
        'grid transition-[grid-template-rows,opacity] motion-reduce:transition-[opacity]',
        glide ? 'duration-200 ease-glide' : 'duration-160 ease-in-out',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        className
      )}
      inert={!open}
      {...props}
    >
      <div className={cn('min-h-0 overflow-hidden', inner)}>{children}</div>
    </div>
  )
}

/** Faded out from 70% down; at `CUT_OUT`, half as tall again, it hides nothing. */
const CUT = 'linear-gradient(to bottom, black 70%, transparent)'
const CUT_OUT = '100% 150%'

/**
 * Something long, cut at `peek` px on a fade until `open` ("Show all"): its height slides from
 * one to the other, and the fade goes with it, so what stands under it is pushed, never thrown.
 */
export function Peek({
  children,
  className,
  open,
  peek,
}: {
  children: ReactNode
  className?: string
  open: boolean
  peek: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const was = useRef(open)
  // Read while rendering, before the DOM changes: cut short even for a moment, a chat at its end
  // would be scrolled up by what is missing. Turned back midway, it is the height it is drawn with.
  const before = useRef<{ from: number; full: number } | null>(null)
  if (was.current !== open) {
    was.current = open
    const el = box.current
    before.current = el && { from: el.offsetHeight, full: el.scrollHeight }
  }
  useLayoutEffect(() => {
    const el = box.current
    const last = before.current
    before.current = null
    if (el === null || last === null || still()) return
    for (const a of el.getAnimations()) a.cancel()
    const frame = (height: number, whole: boolean) => ({
      height: `${height}px`,
      maskImage: CUT,
      maskSize: whole ? CUT_OUT : '100% 100%',
      maxHeight: 'none',
      overflow: 'clip',
    })
    el.animate(
      [frame(last.from, !open), frame(open ? last.full : Math.min(peek, last.full), open)],
      { duration: 160, easing: 'ease-in-out', id: HEIGHT }
    )
  }, [open, peek])
  return (
    <div
      ref={box}
      data-slot="peek"
      className={cn('flow-root', className, !open && 'overflow-hidden')}
      style={open ? undefined : { maskImage: CUT, maxHeight: peek }}
    >
      {children}
    </div>
  )
}
