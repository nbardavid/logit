// What slides over the phone's screen (the side panels, the sheets from the bottom) and the
// small pieces every screen shares.
import { type ReactNode, type Ref, useRef } from 'react'

import { useBack } from '@/lib/back'
import { cn } from '@/lib/utils'

import { useDrag } from './drag'

/** A quiet line in the middle of an empty space. */
export function Quiet({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground animate-in fade-in grid flex-1 place-items-center px-8 pb-24 text-center text-touch duration-160">
      {children}
    </div>
  )
}

/** Over the screen, under a panel: a tap closes. Drawn right before its panel (`drag.ts`). */
function Veil({
  className,
  onClose,
  open,
}: {
  className: string
  open: boolean
  onClose: () => void
}) {
  return (
    <div
      aria-hidden
      className={cn(
        'absolute inset-0 bg-black/25 transition-opacity duration-260 ease-settle',
        className,
        open ? 'opacity-100' : 'pointer-events-none opacity-0'
      )}
      onClick={onClose}
    />
  )
}

const SLIDE =
  'transition-[translate,box-shadow] duration-260 ease-settle motion-reduce:transition-none'

/**
 * A panel over the screen from one side, as the desktop's sidebar and right panel: it slides in
 * over a veil and follows the finger (the shell moves it, by `panel`); a tap on the veil, or
 * the system's back, closes it. Kept mounted, so what it shows stays where it was.
 */
export function Drawer({
  children,
  label,
  onClose,
  open,
  panel,
  side,
}: {
  side: 'left' | 'right'
  open: boolean
  label: string
  panel: Ref<HTMLElement>
  onClose: () => void
  children: ReactNode
}) {
  useBack(open, onClose)
  return (
    <>
      <Veil className="z-20" open={open} onClose={onClose} />
      <aside
        ref={panel}
        aria-label={label}
        inert={!open}
        className={cn(
          'bg-background absolute inset-y-0 z-30 flex w-[min(86vw,380px)] flex-col',
          SLIDE,
          side === 'left' ? 'left-0' : 'right-0',
          open && 'translate-x-0 shadow-dialog',
          !open && side === 'left' && '-translate-x-full',
          !open && side === 'right' && 'translate-x-full'
        )}
      >
        {children}
      </aside>
    </>
  )
}

/** Fields and lists keep their own touches; the rest of a sheet drags it. */
const ownTouch = (target: EventTarget | null) =>
  target instanceof Element && target.closest('input, textarea, select, .phone-scroll') !== null

/**
 * A panel from the bottom over a veil, for a short form or a list of actions. Pulled down, it
 * follows the finger and closes.
 */
export function Sheet({
  children,
  label,
  onClose,
  open,
}: {
  open: boolean
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const panel = useRef<HTMLElement>(null)
  useBack(open, onClose)
  const drag = useDrag({
    pick: (dx, dy, target) =>
      panel.current !== null && dy > Math.abs(dx) && !ownTouch(target)
        ? { edge: 'bottom', open: true, panel: panel.current }
        : null,
    settle: (_edge, stays) => {
      if (!stays) onClose()
    },
  })
  return (
    <>
      <Veil className="z-40" open={open} onClose={onClose} />
      <section
        ref={panel}
        aria-label={label}
        inert={!open}
        data-swipe-own
        className={cn(
          'bg-background pb-safe absolute inset-x-0 bottom-0 z-50 flex max-h-[88%] touch-none flex-col rounded-t-touch',
          SLIDE,
          open ? 'translate-y-0 shadow-dialog' : 'translate-y-full'
        )}
        {...drag}
      >
        <div aria-hidden="true" className="bg-line-strong mx-auto mt-2 h-1 w-9 rounded-full" />
        {children}
      </section>
    </>
  )
}
