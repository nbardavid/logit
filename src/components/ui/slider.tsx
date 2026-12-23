import { Slider as SliderPrimitive } from '@base-ui/react/slider'
import { type ReactNode, useEffect, useState } from 'react'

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

/**
 * A bar to move in along something that runs (a sound): 32px tall, its drawing the caller's
 * (`children`, laid over the track). The hairline shows where it stands under the pointer or
 * from the keyboard. It moves as it is dragged; `max` at 0, there is nowhere to go yet.
 */
export function SeekBar({
  children,
  format,
  label,
  max,
  onSeek,
  value,
}: {
  value: number
  max: number
  label: string
  /** The position, said to a screen reader. */
  format: (v: number) => string
  onSeek: (v: number) => void
  children: ReactNode
}) {
  const still = max === 0
  return (
    <SliderPrimitive.Root
      value={Math.min(value, max)}
      min={0}
      max={max || 1}
      step={0.01}
      disabled={still}
      onValueChange={onSeek}
    >
      <SliderPrimitive.Control className="group/bar flex cursor-pointer touch-none select-none data-disabled:cursor-default">
        <SliderPrimitive.Track className="h-8 w-full">
          {children}
          <SliderPrimitive.Thumb
            aria-label={label}
            getAriaValueText={(_, v) => format(v)}
            className={cn(
              'bg-foreground h-8 w-0.5 rounded-full opacity-0 transition-opacity duration-120 ease-out outline-none',
              'group-hover/bar:opacity-100 has-focus-visible:opacity-100 has-focus-visible:ring-3 has-focus-visible:ring-ring/45',
              still && 'hidden'
            )}
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}
