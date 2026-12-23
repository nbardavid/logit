import { Slider as SliderPrimitive } from '@base-ui/react/slider'
import { useEffect, useState } from 'react'

import { cn } from '@/lib/utils'

/**
 * A value by feel: the track follows the pointer at once, the setting is written when it is
 * let go (`onCommit`), so a drag writes once.
 */
export function Slider({
  className,
  disabled,
  format,
  label,
  max,
  min,
  onCommit,
  onLive,
  step,
  value,
}: {
  value: number
  min: number
  max: number
  step: number
  label: string
  disabled?: boolean
  format: (v: number) => string
  onCommit: (v: number) => void
  /** Each step of a drag, for a live preview. */
  onLive?: (v: number) => void
  /** The track's width: `w-40` by default. */
  className?: string
}) {
  const [live, setLive] = useState(value)
  useEffect(() => setLive(value), [value])
  return (
    <div className={cn('flex items-center gap-3', disabled === true && 'opacity-45')}>
      <SliderPrimitive.Root
        className={className ?? 'w-40'}
        value={live}
        min={min}
        max={max}
        step={step}
        largeStep={step * 5}
        disabled={disabled}
        onValueChange={(v) => {
          setLive(v)
          onLive?.(v)
        }}
        onValueCommitted={(v) => onCommit(v)}
      >
        <SliderPrimitive.Control className="flex h-5 w-full cursor-pointer touch-none items-center select-none data-disabled:cursor-default">
          <SliderPrimitive.Track className="bg-line-strong relative h-1 w-full rounded-full">
            <SliderPrimitive.Indicator className="bg-foreground rounded-full" />
            <SliderPrimitive.Thumb
              aria-label={label}
              className="size-3.5 rounded-full bg-white shadow-knob outline-none focus-visible:ring-3 focus-visible:ring-ring/45"
            />
          </SliderPrimitive.Track>
        </SliderPrimitive.Control>
      </SliderPrimitive.Root>
      <span className="text-muted-foreground w-10 text-right text-xs tabular-nums">
        {format(live)}
      </span>
    </div>
  )
}
