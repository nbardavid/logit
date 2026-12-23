// What slides over the phone's screen (the side panels, the sheets from the bottom) and the
// small pieces every screen shares.
import { type ReactNode, type Ref, useRef } from 'react'

import { cn } from '@/lib/utils'

import { useBack } from './back'
import { useDrag } from './drag'

/** A 44px round touch target in a bar. */
export function IconButton({
  children,
  disabled = false,
  label,
  onClick,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      className="text-foreground active:bg-active relative grid size-11 flex-none place-items-center rounded-full transition-[background-color,opacity] duration-120 disabled:opacity-40"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** A quiet line in the middle of an empty space. */
export function Quiet({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground animate-in fade-in grid flex-1 place-items-center px-8 pb-24 text-center text-[15px] duration-160">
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
        'absolute inset-0 bg-black/25 transition-opacity duration-260 ease-out',
        className,
        open ? 'opacity-100' : 'pointer-events-none opacity-0'
      )}
      onClick={onClose}
    />
  )
}

const SLIDE = 'transition-[translate] duration-260 ease-out motion-reduce:transition-none'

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
          open && 'translate-x-0',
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
          'bg-background pb-safe absolute inset-x-0 bottom-0 z-50 flex max-h-[88%] touch-none flex-col rounded-t-2xl',
          SLIDE,
          open ? 'translate-y-0' : 'translate-y-full'
        )}
        {...drag}
      >
        <div aria-hidden="true" className="bg-line-strong mx-auto mt-2 h-1 w-9 rounded-full" />
        {children}
      </section>
    </>
  )
}
