import { SquareDashedMousePointerIcon, XIcon } from 'lucide-react'

import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

import { type Grab, grabLabel } from '../chat/grab'

const POP = 'animate-in fade-in zoom-in-95 duration-240 ease-out'

/**
 * What the user pointed at in the Browser, in their words ("Pay button"): each with its × over
 * a composer, bare over the prompt that sent them.
 */
export function GrabChips({
  className,
  grabs,
  onRemove,
}: {
  grabs: readonly Grab[]
  onRemove?: (index: number) => void
  className?: string
}) {
  if (grabs.length === 0) return null
  return (
    <div role="list" aria-label="From the page" className={cn('flex flex-wrap gap-1.5', className)}>
      {grabs.map((grab, i) => {
        const label = grabLabel(grab)
        return (
          <div
            // Two buttons may read the same: its place tells them apart.
            // oxlint-disable-next-line no-array-index-key
            key={i}
            role="listitem"
            title={label}
            className={cn(
              'bg-chrome inline-flex h-6 max-w-60 min-w-0 items-center gap-1.5 rounded-md border pl-1.5 text-xs',
              onRemove ? 'pr-0.5' : 'pr-2',
              onRemove && POP
            )}
          >
            <SquareDashedMousePointerIcon aria-hidden className="text-label size-3.5 flex-none" />
            <span className="text-foreground min-w-0 truncate">
              {grab.name === '' ? label : grab.name}
            </span>
            {grab.name !== '' && <span className="text-faint flex-none">{grab.kind}</span>}
            {onRemove && (
              <IconButton
                size="icon-xs"
                tip={false}
                label={`Remove ${label}`}
                onClick={() => onRemove(i)}
              >
                <XIcon />
              </IconButton>
            )}
          </div>
        )
      })}
    </div>
  )
}
