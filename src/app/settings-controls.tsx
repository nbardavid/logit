// The controls only Settings has: a text written when it is left, the loaders and the chat
// backgrounds to pick from. Every other kind of value has its control in components/ui.

import { ChevronsUpDownIcon, SparklesIcon } from 'lucide-react'
import { type MouseEvent, useEffect, useState } from 'react'

import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Pressable } from '@/components/ui/pressable'
import { Radio, RadioGroup } from '@/components/ui/radio-group'
import { selectTrigger } from '@/components/ui/select-menu'
import { cn } from '@/lib/utils'

import { BrailleDots, BrailleSpinner } from './braille-spinner'
import { isLoader, type Loader, LOADER_LABELS } from './loaders'
import { SceneCanvas } from './wallpaper'
import { NO_WALLPAPER, type SceneFile } from './wallpapers'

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

const tileFrame = cn(
  'border-border bg-background relative aspect-[16/10] w-full overflow-hidden rounded-md border transition-[outline-color,border-color] duration-120 ease-out',
  'outline-2 outline-offset-2 outline-transparent',
  'group-hover/tile:border-line-strong group-aria-checked/tile:outline-foreground',
  'group-focus-visible/tile:outline-ring'
)
const tileClass =
  'group/tile text-muted-foreground hover:text-foreground aria-checked:text-foreground flex min-w-0 flex-col gap-2 text-left transition-[color] duration-120 ease-out outline-none'

/**
 * The chat backgrounds as tiles: None, every scene in the backgrounds folder (right-click one
 * to change or delete it), and Ask Claude, which opens a chat that makes a new one.
 */
export function BackgroundTiles({
  onAsk,
  onChange,
  onMenu,
  scenes,
  value,
}: {
  scenes: readonly SceneFile[]
  /** 'None' or the picked scene's id. */
  value: string
  onChange: (id: string) => void
  onMenu: (scene: SceneFile, e: MouseEvent) => void
  /** Undefined while the backgrounds folder is unknown: Claude would not know where to write. */
  onAsk?: () => void
}) {
  return (
    <div className="grid grid-cols-4 gap-3">
      <RadioGroup label="Background" className="contents">
        {[undefined, ...scenes].map((scene) => {
          const id = scene?.id ?? NO_WALLPAPER
          return (
            <Radio
              key={id}
              checked={value === id}
              className={tileClass}
              onClick={() => onChange(id)}
              onContextMenu={(e) => {
                e.preventDefault()
                if (scene) onMenu(scene, e)
              }}
            >
              <span className={tileFrame}>
                {scene && (
                  <SceneCanvas key={scene.code} code={scene.code} cols={90} className="size-full" />
                )}
              </span>
              <span className="truncate text-xs font-medium">{scene?.name ?? 'None'}</span>
            </Radio>
          )
        })}
      </RadioGroup>
      <Pressable
        className={cn(tileClass, 'disabled:opacity-50')}
        disabled={onAsk === undefined}
        onClick={onAsk}
      >
        <span className={cn(tileFrame, 'bg-chrome text-faint grid place-items-center')}>
          <SparklesIcon className="size-4" />
        </span>
        <span className="text-xs font-medium">Ask Claude…</span>
      </Pressable>
    </div>
  )
}
