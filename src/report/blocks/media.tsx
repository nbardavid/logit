// A screen's picture: an image, or a short clip that plays by itself, in a loop, without
// sound, only while it is in view (never under reduced motion: its first frame stands).
import { PlayIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { cn } from '@/lib/utils'

/** Whether a screen (its path, or its URL) is a clip. */
export const isClip = (src: string) => /^data:video\/|\.(mp4|mov|webm)$/i.test(src)

/** The thumbnail: fills its frame from the top; a clip has a small mark in its corner. */
export function Media({
  alt,
  className,
  onError,
  src,
}: {
  src: string
  alt: string
  className?: string
  onError?: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const clip = isClip(src)
  useEffect(() => {
    const el = video.current
    if (!clip || el === null) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const seen = new IntersectionObserver(([entry]) => {
      // A play cut short by a pause rejects: nothing to do about it.
      if (entry?.isIntersecting === true) el.play().catch(() => {})
      else el.pause()
    })
    seen.observe(el)
    return () => seen.disconnect()
  }, [clip, src])
  if (!clip)
    return (
      <img
        src={src}
        alt={alt}
        draggable={false}
        loading="lazy"
        onError={onError}
        className={className}
      />
    )
  return (
    <span className="relative block">
      <video
        ref={video}
        src={src}
        aria-label={alt}
        muted
        loop
        playsInline
        preload="auto"
        onError={onError}
        className={className}
      />
      <span
        aria-hidden
        className={cn(
          'bg-foreground/70 text-background absolute bottom-2 left-2 flex h-5 items-center gap-1',
          'rounded-sm px-1.5 text-xs font-medium'
        )}
      >
        <PlayIcon className="size-2.5 fill-current" />
        Clip
      </span>
    </span>
  )
}
