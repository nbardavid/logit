import { cn } from '@/lib/utils'

import { touchFieldClass } from './input'

/** The phone's select: the system's own wheel, in the phone's field. The window has `SelectMenu`. */
export function NativeSelect({ className, ...props }: React.ComponentProps<'select'>) {
  return <select className={cn(touchFieldClass, 'h-11', className)} {...props} />
}
