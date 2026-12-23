import { MinusIcon, PlusIcon } from 'lucide-react'

import { IconButton } from './icon-button'

/** An exact value: − 12.5 +, and ↑/↓ while focused. */
export function Stepper({
  label,
  max,
  min,
  onChange,
  step,
  value,
}: {
  value: number
  min: number
  max: number
  step: number
  label: string
  onChange: (v: number) => void
}) {
  const by = (n: number) =>
    onChange(Math.min(max, Math.max(min, Math.round((value + n) * 100) / 100)))
  return (
    <div
      className="border-border bg-background flex h-7 items-center rounded-lg border"
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') by(step)
        else if (e.key === 'ArrowDown') by(-step)
        else return
        e.preventDefault()
      }}
    >
      <IconButton
        tip={false}
        tabIndex={-1}
        label={`Smaller ${label}`}
        disabled={value <= min}
        onClick={() => by(-step)}
      >
        <MinusIcon />
      </IconButton>
      <span className="w-10 text-center text-sm tabular-nums">{value}</span>
      <IconButton
        tip={false}
        tabIndex={-1}
        label={`Larger ${label}`}
        disabled={value >= max}
        onClick={() => by(step)}
      >
        <PlusIcon />
      </IconButton>
    </div>
  )
}
