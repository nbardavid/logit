import { cn } from '@/lib/utils'

import mark from '../assets/mark.webp'

/** logit's mark inside the window: the app icon's own picture (DESIGN.md › Identity). */
export function Mark({ className }: { className?: string }) {
  return (
    <img src={mark} alt="" draggable={false} className={cn('flex-none rounded-xl', className)} />
  )
}
