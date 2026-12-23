import { ChevronRightIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

/** The one mark of what folds: right while shut, turned down while open, with the fold. */
export function Chevron({ className, open }: { open: boolean; className?: string }) {
  return (
    <ChevronRightIcon
      aria-hidden
      className={cn(
        'size-3.5 flex-none transition-[rotate,color,opacity] duration-180 ease-in-out motion-reduce:transition-none',
        open && 'rotate-90',
        className
      )}
    />
  )
}
