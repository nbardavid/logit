import { XIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import { IconButton } from './icon-button'
import { Pressable } from './pressable'

/** Around a tab and its ×: names the group they show in, and the fill the × fades over. */
export const tabFrame = (active: boolean) =>
  cn(
    'group/tab relative flex items-center',
    active ? '[--tab:var(--muted)]' : '[--tab:var(--background)]'
  )

/** A tab, the same over the chat, the right panel and the dock: 28px of plain text, the
 * current one a `muted` pill, which slides from one to the next (`usePill`). */
export function Tab({
  active,
  className,
  ...props
}: React.ComponentProps<'button'> & { active: boolean }) {
  return (
    <Pressable
      role="tab"
      aria-selected={active}
      data-pill={active || undefined}
      className={cn(
        '[--give:0.96] flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2.5 text-sm whitespace-nowrap',
        active ? 'bg-muted text-foreground' : 'text-faint group-hover/tab:text-muted-foreground',
        className
      )}
      {...props}
    />
  )
}

/** The tab's ×: over its end on hover or focus, on a fade, rather than a slot kept empty. */
export function TabClose({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <span className="pointer-events-none absolute top-1/2 right-0 flex h-7 -translate-y-1/2 items-center rounded-r-md bg-linear-to-r from-transparent to-(--tab) to-40% pr-1 pl-5 opacity-0 transition-opacity duration-120 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100">
      <IconButton
        label={`Close ${label}`}
        tip={false}
        size="icon-xs"
        className="pointer-events-auto"
        onClick={onClose}
      >
        <XIcon className="size-3.5" />
      </IconButton>
    </span>
  )
}
