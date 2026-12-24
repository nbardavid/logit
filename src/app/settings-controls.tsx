// The controls only Settings has: a text written when it is left, the loaders to pick
// from. Every other kind of value has its control in components/ui.

import { ChevronsUpDownIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Radio, RadioGroup } from '@/components/ui/radio-group'
import { selectTrigger } from '@/components/ui/select-menu'
import { cn } from '@/lib/utils'

import { BrailleDots, BrailleSpinner } from './braille-spinner'
import { isLoader, type Loader, LOADER_LABELS } from './loaders'

/** A loader, picked from a grid of them all playing; the trigger plays the current one. */
export function LoaderPicker({
  dots,
  label,
  onChange,
  options,
  value,
}: {
  options: string[]
  value: string
  label: string
  /** The status loader is drawn as ink dots, as the sidebar shows it. */
  dots: boolean
  onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const loaders = options.filter(isLoader)
  const draw = (loader: Loader, className?: string) =>
    dots ? (
      <BrailleDots loader={loader} className={className} />
    ) : (
      <BrailleSpinner loader={loader} className={cn('text-md', className)} />
    )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={selectTrigger} aria-label={label}>
        <span className="grid min-w-4 place-items-center">{isLoader(value) && draw(value)}</span>
        <span className="flex-1 text-left">{isLoader(value) ? LOADER_LABELS[value] : value}</span>
        <ChevronsUpDownIcon className="text-faint size-3" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={label} className="w-[384px] p-1.5">
        <RadioGroup label={label} columns={6} follow={false} className="grid grid-cols-6 gap-1">
          {loaders.map((loader) => (
            <Radio
              key={loader}
              checked={value === loader}
              autoFocus={value === loader}
              className="text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:bg-hover aria-checked:bg-active aria-checked:text-foreground flex h-14 flex-col items-center justify-center gap-1.5 rounded-md outline-none"
              onClick={() => {
                onChange(loader)
                setOpen(false)
              }}
            >
              {dots ? (
                <BrailleDots loader={loader} />
              ) : (
                <BrailleSpinner loader={loader} className="text-md" />
              )}
              <span className="text-2xs">{LOADER_LABELS[loader]}</span>
            </Radio>
          ))}
        </RadioGroup>
      </PopoverContent>
    </Popover>
  )
}

/** A text value, written when it is left or on Enter. */
export function TextField({
  label,
  mono,
  onChange,
  placeholder,
  value,
}: {
  value: string
  label: string
  placeholder?: string
  mono?: boolean
  onChange: (v: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <Input
      className={cn('w-60', mono === true && 'font-mono text-xs')}
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onChange(draft)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}
