import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

/** The ink and size of every group's name: over rows, a card, a menu's items. */
export const labelClass = 'text-faint text-xs font-medium'

/** A group's name over its rows, 24px: an optional count after it, an action at its end. */
export function SectionLabel({
  action,
  children,
  className,
  count,
  ...props
}: React.ComponentProps<'div'> & { count?: number; action?: ReactNode }) {
  return (
    <div className={cn(labelClass, 'flex h-6 items-center gap-1 px-2', className)} {...props}>
      <span className="truncate">{children}</span>
      {count !== undefined && <span className="font-normal tabular-nums">{count}</span>}
      {action !== undefined && <span className="ml-auto flex flex-none">{action}</span>}
    </div>
  )
}
