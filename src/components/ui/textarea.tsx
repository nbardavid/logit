import type * as React from 'react'

import { cn } from '@/lib/utils'

import { bareFieldClass, fieldClass, type FieldLook, touchFieldClass } from './input'

const LOOK: Record<FieldLook, string> = {
  bare: cn(bareFieldClass, 'resize-none'),
  field: cn(fieldClass, 'field-sizing-content min-h-16 resize-none py-1.5'),
  touch: cn(touchFieldClass, 'resize-none py-2.5'),
}

/** Several lines of text. The boxed one grows with what is typed in it. */
function Textarea({
  className,
  look = 'field',
  ...props
}: React.ComponentProps<'textarea'> & { look?: FieldLook }) {
  return <textarea className={cn(LOOK[look], className)} data-slot="textarea" {...props} />
}

export { Textarea }
