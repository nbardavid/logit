import { XIcon } from 'lucide-react'
import { useRef, useState } from 'react'

import { IconButton } from '@/components/ui/icon-button'
import { Pressable } from '@/components/ui/pressable'
import { Presence } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { Image } from '../chat/model'

import { type Zoom, ZoomedShot } from '../report/blocks'
import { imageUrl } from './pasted-images'

const POP = 'animate-in fade-in zoom-in-95 duration-160 ease-out'

/**
 * Pasted images as thumbnails: square and removable over a composer, or at their own
 * shape over the prompt that sent them, where a click shows them larger.
 */
export function ImageStrip({
  className,
  images,
  onRemove,
}: {
  images: readonly Image[]
  /** Over the composer: each thumbnail has its ×. */
  onRemove?: (index: number) => void
  className?: string
}) {
  const [zoom, setZoom] = useState<Zoom | null>(null)
  const from = useRef<HTMLButtonElement | null>(null)
  if (images.length === 0) return null
  const open = (step: number, button: HTMLButtonElement) => {
    from.current = button
    setZoom({
      side: 'after',
      step,
      steps: images.map((image, i) => ({ after: imageUrl(image), caption: `Image ${i + 1}` })),
    })
  }
  const close = () => {
    setZoom(null)
    requestAnimationFrame(() => from.current?.focus({ preventScroll: true }))
  }
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {images.map((image, i) => (
        // Pasted twice, an image is twice the same data: its place tells them apart.
        // oxlint-disable-next-line no-array-index-key
        <div key={i} className={cn('group/image relative flex-none', POP)}>
          {onRemove ? (
            <img
              src={imageUrl(image)}
              alt={`Image ${i + 1}`}
              draggable={false}
              className="bg-background size-14 rounded-md border object-cover"
            />
          ) : (
            <Pressable
              look="picture"
              aria-label={`Show image ${i + 1} larger`}
              className="rounded-md"
              onClick={(e) => open(i, e.currentTarget)}
            >
              <img
                src={imageUrl(image)}
                alt={`Image ${i + 1}`}
                draggable={false}
                className="bg-background max-h-40 max-w-60 rounded-md border object-cover"
              />
            </Pressable>
          )}
          {onRemove && (
            <IconButton
              variant="default"
              size="icon-dot"
              tip={false}
              label={`Remove image ${i + 1}`}
              className="absolute -top-1.5 -right-1.5 opacity-0 transition-opacity group-hover/image:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:before:absolute pointer-coarse:before:-inset-3"
              onClick={() => onRemove(i)}
            >
              <XIcon />
            </IconButton>
          )}
        </div>
      ))}
      <Presence>
        {zoom !== null && <ZoomedShot zoom={zoom} onZoom={setZoom} onClose={close} />}
      </Presence>
    </div>
  )
}
