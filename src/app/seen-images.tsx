// The images Claude looked at while it worked (a screenshot a tool took, a picture it read), as
// one line of small tiles under the run of work that gave them: nothing to call, they show by
// themselves. What Claude means the user to see is a `show` block, drawn large.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Pressable } from '@/components/ui/pressable'
import { Presence } from '@/lib/presence'

import type { SeenImage } from '../chat/seen'

import { type Zoom, ZoomedShot } from '../report/blocks'
import { Media } from '../report/blocks/media'
import { Placeholder } from '../report/blocks/screens'
import { useAnnotate } from './annotate'
import { In } from './enter'
import { useShots } from './shots'

// A tile and the gap after it: 96px (`w-24`) and 6px (`gap-1.5`).
const TILE = 96
const GAP = 6

const RISE = 'animate-in fade-in slide-in-from-bottom-[6px] duration-200 ease-out'

export function SeenImages({ cwd, images }: { images: readonly SeenImage[]; cwd: string }) {
  const paths = useMemo(() => images.map((i) => i.src), [images])
  const shots = useShots(cwd, paths)
  const annotate = useAnnotate()
  const [zoom, setZoom] = useState<Zoom | null>(null)
  const from = useRef<HTMLButtonElement | null>(null)
  // How many tiles the line holds; past that, the last one says how many more there are.
  const line = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(1)
  const none = images.length === 0
  useLayoutEffect(() => {
    const el = line.current
    if (!el) return
    // A hidden tab has no width: it keeps what it had.
    const measure = () => {
      if (el.clientWidth > 0) setFit(Math.max(1, Math.floor((el.clientWidth + GAP) / (TILE + GAP))))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [none])
  if (none) return null
  const drawn = images.length > fit ? images.slice(0, Math.max(1, fit - 1)) : images
  const more = images.length - drawn.length
  const open = (step: number, button: HTMLButtonElement) => {
    from.current = button
    setZoom({
      side: 'after',
      step,
      steps: images.map((i) => ({ after: shots.url(i.src), caption: i.caption })),
    })
  }
  const close = () => {
    setZoom(null)
    requestAnimationFrame(() => from.current?.focus({ preventScroll: true }))
  }
  return (
    <div className="pt-1 pb-1">
      <div ref={line} className="flex gap-1.5">
        {drawn.map((image, step) => {
          const shot = shots.image(image.src)
          return (
            <In key={image.src} enter={RISE} className="aspect-[16/10] w-24 flex-none">
              {shot.state === 'ready' ? (
                <Pressable
                  look="picture"
                  className="frame bg-background overflow-hidden rounded-md"
                  aria-label={`${image.caption}: view larger`}
                  title={image.caption}
                  onClick={(e) => open(step, e.currentTarget)}
                >
                  <Media
                    src={shot.url}
                    alt={image.caption}
                    onError={() => shots.failed(image.src)}
                    className="animate-in fade-in block aspect-[16/10] w-full object-cover object-top duration-160"
                  />
                </Pressable>
              ) : (
                <Placeholder shot={shot} src={image.caption} small />
              )}
            </In>
          )
        })}
        {more > 0 && (
          <Pressable
            className="bg-active text-muted-foreground hover:text-foreground flex aspect-[16/10] w-24 flex-none items-center justify-center rounded-md text-sm tabular-nums"
            aria-label={`${more} more ${more === 1 ? 'image' : 'images'}: view larger`}
            onClick={(e) => open(drawn.length, e.currentTarget)}
          >
            +{more}
          </Pressable>
        )}
      </div>
      <Presence>
        {zoom !== null && (
          <ZoomedShot zoom={zoom} onZoom={setZoom} onClose={close} onAnnotate={annotate} />
        )}
      </Presence>
    </div>
  )
}
