import { type ReactNode, useRef } from 'react'

import { usePill } from '@/lib/motion'
import { cn } from '@/lib/utils'

import { Radio, RadioGroup } from './radio-group'

/** A few short values on one scale, or two sides of one thing. `touch` is the phone's, the
 * width of its screen. */
export function Segmented<T extends string>({
  className,
  label,
  onChange,
  options,
  touch = false,
  value,
}: {
  /** The values, or each with the words it shows. */
  options: readonly (T | { value: T; label: ReactNode })[]
  value: T
  label: string
  onChange: (v: T) => void
  touch?: boolean
  className?: string
}) {
  const list = useRef<HTMLDivElement>(null)
  usePill(list, value)
  return (
    <RadioGroup
      ref={list}
      label={label}
      columns={options.length}
      className={cn(
        'relative gap-0.5 rounded-lg p-0.5',
        touch ? 'bg-active flex min-w-full' : 'bg-hover inline-flex flex-none',
        className
      )}
    >
      {options.map((option) => {
        const it = typeof option === 'string' ? { label: option, value: option } : option
        return (
          <Radio
            key={it.value}
            checked={value === it.value}
            data-pill={value === it.value || undefined}
            className={cn(
              'relative text-muted-foreground hover:text-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-pill truncate rounded-md text-center font-medium tabular-nums [--give:0.95]',
              touch ? 'h-8 min-w-0 flex-1 px-3 text-touch' : 'h-6 min-w-11 px-2.5 text-xs'
            )}
            onClick={() => onChange(it.value)}
          >
            {it.label}
          </Radio>
        )
      })}
    </RadioGroup>
  )
}
