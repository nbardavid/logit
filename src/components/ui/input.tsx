import type * as React from 'react'

import { Input as InputPrimitive } from '@base-ui/react/input'

import { cn } from '@/lib/utils'

/** A text field, as `.input` draws it: hairline, tan border and halo while typing. */
const fieldClass =
  'border-input bg-background text-foreground hover:border-muted-foreground placeholder:text-label focus-visible:border-ring focus-visible:ring-ring/22 aria-invalid:border-critical w-full min-w-0 rounded-lg border px-2.5 text-sm transition-[border-color,box-shadow] duration-120 outline-none select-text focus-visible:ring-3 disabled:cursor-default disabled:opacity-45'

/** What a surface that is already a field holds (a search row, a composer): the words alone. */
const bareFieldClass =
  'text-foreground placeholder:text-label min-w-0 flex-1 border-0 bg-transparent p-0 text-sm outline-none select-text'

/** The phone's: 44px tall, on the well. */
const touchFieldClass =
  'bg-well text-foreground focus:border-line-strong w-full min-w-0 rounded-xl border px-3 text-touch outline-none'

/** `field` (the boxed one), `bare` or `touch`. */
type FieldLook = 'field' | 'bare' | 'touch'

const INPUT: Record<FieldLook, string> = {
  bare: bareFieldClass,
  field: cn(fieldClass, 'h-7'),
  touch: cn(touchFieldClass, 'h-11'),
}

function Input({
  className,
  look = 'field',
  type,
  ...props
}: React.ComponentProps<'input'> & { look?: FieldLook }) {
  return (
    <InputPrimitive
      className={cn(INPUT[look], className)}
      data-slot="input"
      type={type}
      {...props}
    />
  )
}

export { bareFieldClass, fieldClass, type FieldLook, Input, touchFieldClass }
