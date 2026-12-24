import { ImageOffIcon } from 'lucide-react'

import { Pressable } from '@/components/ui/pressable'
import { cn } from '@/lib/utils'

import type { ScreensBlock, ScreenStep } from './types'

import { isClip, Media } from './media'
import { NotedClip } from './noted-clip'
import { BlockHead, has, type Shot, useBlockActions } from './primitives'

const SIDE_WORD = { after: 'After', before: 'Before' } as const

type Side = 'before' | 'after'

/** A screen that can't be drawn yet, or at all: the frame's place, so nothing jumps. */
export function Placeholder({
  shot,
  small = false,
  src,
}: {
  shot: Shot
  src: string
  /** A small tile: the mark alone, its words on hover. */
  small?: boolean
}) {
  if (shot.state === 'loading')
    return (
      <div
        role="img"
        aria-label="Loading the screen"
        className={cn(
          'bg-active aspect-[16/10] animate-pulse motion-reduce:animate-none',
          small ? 'rounded-md' : 'rounded-lg'
        )}
      />
    )
  if (shot.state !== 'missing') return null
  const name = src.split('/').at(-1) ?? src
  if (small)
    return (
      <div
        role="img"
        aria-label={`Image not shown: ${name}, ${shot.reason}`}
        title={`${name}: ${shot.reason}`}
        className="bg-chrome border-border text-faint flex aspect-[16/10] items-center justify-center rounded-md border border-dashed"
      >
        <ImageOffIcon className="size-4" />
      </div>
    )
  return (
    <div
      role="img"
      aria-label={`Screen not shown: ${shot.reason}`}
      title={shot.reason}
      className="bg-chrome border-border text-faint flex aspect-[16/10] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 text-center text-xs"
    >
      <ImageOffIcon className="size-4" />
      <span className="text-muted-foreground font-medium">
        {/no file/i.test(shot.reason) ? 'Image not found' : 'Image not shown'}
      </span>
      <span className="max-w-full truncate font-mono">{name}</span>
    </div>
  )
}

const isNotable = (src: string, url: string) => isClip(src) || isClip(url)

/** One screen in its rounded frame: a click shows it larger. */
function Frame({
  caption,
  notes = [],
  onOpen,
  side,
  src,
  word,
}: {
  side: Side
  src: string | undefined
  word: string | null
  caption: string
  /** What a clip says as it plays. */
  notes?: ScreenStep['notes']
  onOpen: ((from: HTMLButtonElement, at?: number) => void) | null
}) {
  const { image, imageFailed } = useBlockActions()
  if (!has(src)) {
    return (
      <div className="bg-chrome border-border text-faint hidden aspect-[16/10] place-items-center rounded-lg border border-dashed text-xs @min-[420px]/report:grid">
        No {side} screen
      </div>
    )
  }
  const shot: Shot = image === undefined ? { state: 'ready', url: src } : image(src)
  if (notes.length > 0 && shot.state === 'ready' && isNotable(src, shot.url))
    return (
      <NotedClip
        src={shot.url}
        alt={has(caption) ? caption : 'Clip'}
        notes={notes}
        onError={() => imageFailed?.(src)}
        onOpen={onOpen === null ? null : (at, from) => onOpen(from, at)}
        className={cn(image !== undefined && 'animate-in fade-in duration-160')}
      />
    )
  return (
    <figure className="group/frame min-w-0">
      {/* The place itself, whatever is drawn in it: WebKit lays out between one drawing and the
          next (a picture that fails), and a chat at its end would be left above it. */}
      <div className="aspect-[16/10]">
        {shot.state === 'ready' ? (
          <Pressable
            look="picture"
            disabled={onOpen === null}
            className="frame bg-background overflow-hidden rounded-lg"
            aria-label={`${word ?? 'Screen'}: view larger`}
            onClick={(e) => onOpen?.(e.currentTarget)}
          >
            <Media
              src={shot.url}
              alt={word ?? 'Screen'}
              onError={() => imageFailed?.(src)}
              className={cn(
                'block aspect-[16/10] w-full object-cover object-top',
                // Read from disk after the block rose: it fades in over its placeholder's place.
                image !== undefined && 'animate-in fade-in duration-160'
              )}
            />
          </Pressable>
        ) : (
          <Placeholder shot={shot} src={src} />
        )}
      </div>
      {word !== null && (
        <figcaption className="mt-2 flex items-center gap-1.5 text-xs leading-4">
          <span
            className={cn(
              'size-1.5 rounded-full',
              side === 'after' ? 'bg-foreground' : 'bg-line-strong'
            )}
          />
          <span
            className={side === 'after' ? 'text-foreground font-medium' : 'text-muted-foreground'}
          >
            {word}
          </span>
        </figcaption>
      )}
    </figure>
  )
}

function Step({
  i,
  n,
  step,
  steps,
}: {
  step: ScreenStep
  i: number
  n: number
  steps: ScreenStep[]
}) {
  const { onZoom } = useBlockActions()
  const sides = (['before', 'after'] as const).filter((s) => has(step[s]))
  const pair = sides.length === 2
  return (
    <div className="flex flex-col gap-2">
      {(has(step.caption) || n > 1) && (
        <p className="flex gap-2 text-sm leading-5">
          {n > 1 && <span className="text-faint w-3 flex-none tabular-nums">{i + 1}</span>}
          <span className="text-foreground min-w-0 font-medium break-words select-text">
            {step.caption}
          </span>
        </p>
      )}
      <div className={cn('grid gap-3', pair ? '@min-[420px]/report:grid-cols-2' : 'max-w-[560px]')}>
        {(pair ? (['before', 'after'] as const) : sides).map((side) => (
          <Frame
            key={side}
            side={side}
            src={step[side]}
            caption={step.caption}
            notes={pair ? undefined : step.notes}
            word={pair ? SIDE_WORD[side] : null}
            onOpen={
              onZoom === undefined ? null : (from, at) => onZoom({ at, side, step: i, steps }, from)
            }
          />
        ))}
      </div>
    </div>
  )
}

/** Screens: one before/after pair, one screen alone, or a flow of numbered steps. */
export function Screens({ steps, title = 'Screens' }: Omit<ScreensBlock, 'kind'>) {
  const list = steps.filter((s) => has(s.before) || has(s.after) || has(s.caption))
  if (list.length === 0) return null
  return (
    <section>
      <BlockHead count={list.length > 1 ? `${list.length} steps` : undefined}>{title}</BlockHead>
      <div className="flex flex-col gap-5">
        {list.map((s, i) => (
          // oxlint-disable-next-line no-array-index-key -- steps are in order and may repeat
          <Step key={i} step={s} i={i} n={list.length} steps={list} />
        ))}
      </div>
    </section>
  )
}
