import type * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * A shortcut as a plain glyph, `⌘N`, `⇧⌘T`: no box, faint, sans; `onInk` on the ink button
 * and in a tooltip. The boxed caps are ⌘P's footer legend (picker.tsx, `KbdBox`) and an
 * option row's number (question-card.tsx).
 */
function Kbd({
  className,
  onInk = false,
  ...props
}: React.ComponentProps<'kbd'> & { onInk?: boolean }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-auto items-center px-0 font-sans text-xs tracking-wide select-none',
        onInk ? 'text-primary-foreground/60' : 'text-faint',
        className
      )}
      data-slot="kbd"
      {...props}
    />
  )
}

export { Kbd }
