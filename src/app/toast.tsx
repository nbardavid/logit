import { XIcon } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useState } from 'react'

import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

/** "Error: Could not…" reads as "Could not…": the title already says it failed. */
export const errorText = (error: unknown) => String(error).replace(/^(?:Error:\s*)+/i, '')

interface Props {
  role: 'alert' | 'status'
  /** Where it floats, when not at the bottom of its pane. */
  className?: string
  /** Gone for good, once its fade-out ended. */
  onClose: () => void
  /** Dismisses itself after this long, counted again whenever the pointer leaves it. */
  timeout?: number
  /** Given `close`, so a button inside fades the toast out like × does. */
  children: (close: () => void) => ReactNode
}

/**
 * A toast at the bottom right of the pane it sits in (its parent is `relative`), 16px from
 * its edges, out of the reading column: rises in (200ms),
 * fades out (DESIGN.md: 120ms ease-in), × to close, held while the pointer is over it.
 */
export function Toast({ children, className, onClose, role, timeout }: Props) {
  const [leaving, setLeaving] = useState(false)
  const [held, setHeld] = useState(false)
  const close = useCallback(() => setLeaving(true), [])
  useEffect(() => {
    if (timeout === undefined || held || leaving) return
    const timer = setTimeout(close, timeout)
    return () => clearTimeout(timer)
  }, [close, held, leaving, timeout])
  return (
    <div
      className={cn(
        'bg-background absolute right-4 bottom-4 z-4 flex w-[360px] max-w-[calc(100%-32px)] animate-[rise_0.3s_var(--ease-soft)] gap-2.5 rounded-xl py-3 pr-2 pl-3.5 shadow-popover',
        leaving && 'animate-out fade-out fill-mode-forwards duration-120 ease-in',
        className
      )}
      role={role}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onAnimationEnd={(e) => leaving && e.target === e.currentTarget && onClose()}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">{children(close)}</div>
      <IconButton className="-mt-1 flex-none" label="Dismiss" onClick={close} tip={false}>
        <XIcon />
      </IconButton>
    </div>
  )
}

/** Something that failed: what was being done, and why it failed. */
export interface Notice {
  title: string
  text: string
}

const TITLE = 'flex min-w-0 items-center gap-2 font-semibold'
const TEXT = 'text-muted-foreground text-xs [overflow-wrap:anywhere]'

/** A failure: what was being done, and why; gone after 6s unless the pointer holds it. */
export function NoticeToast({
  className,
  notice,
  onClose,
}: {
  notice: Notice
  className?: string
  onClose: () => void
}) {
  return (
    <Toast role="alert" className={className} timeout={6000} onClose={onClose}>
      {() => (
        <>
          <span className={TITLE}>{notice.title}</span>
          <span className={TEXT}>{notice.text}</span>
        </>
      )}
    </Toast>
  )
}
