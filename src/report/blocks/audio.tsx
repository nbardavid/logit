// Sounds to play where they stand: play or pause, the sound's own shape as the bar to move
// in, and the time. One plays at a time; leaving the chat stops it.
import { PauseIcon, PlayIcon, VolumeOffIcon } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'

import { IconButton } from '@/components/ui/icon-button'
import { SeekBar } from '@/components/ui/slider'
import { cn } from '@/lib/utils'

import type { AudioBlock } from './types'

import { BlockHead, CARD, has, type Shot, useBlockActions } from './primitives'
import { barsPath, clock, knownPeaks, readPeaks } from './waveform'

/** The bar's height: the button's beside it. */
const HEIGHT = 32
/** What ← and → move by, in seconds. */
const JUMP = 5

/** The sound playing now, wherever it is drawn. */
let playingNow: HTMLAudioElement | null = null

/** The sound's shape at the width it is given, read once it comes into view. */
function useWave(url: string) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [peaks, setPeaks] = useState(() => knownPeaks(url))
  useEffect(() => {
    const el = box.current
    if (el === null) return
    const sized = new ResizeObserver(() => setWidth(el.clientWidth))
    sized.observe(el)
    let live = true
    const seen = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting !== true) return
      seen.disconnect()
      void readPeaks(url).then((p) => {
        if (live && p !== null) setPeaks(p)
      })
    })
    seen.observe(el)
    return () => {
      live = false
      sized.disconnect()
      seen.disconnect()
    }
  }, [url])
  return { box, drawn: peaks !== null, path: barsPath(peaks, width, HEIGHT) }
}

function Player({ name, onError, url }: { name: string; url: string; onError: () => void }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const { box, drawn, path } = useWave(url)
  // A sound under a second still lasts one.
  const total = clock(Math.max(1, Math.round(length)))

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() {
      setTime(audio.current?.currentTime ?? 0)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const toggle = () => {
    const el = audio.current
    if (el === null) return
    if (!el.paused) {
      el.pause()
      return
    }
    if (playingNow !== el) playingNow?.pause()
    playingNow = el
    // A play cut short by a pause rejects; a sound that can't play says so by `onError`.
    el.play().catch(() => {})
  }
  const seek = (to: number) => {
    const el = audio.current
    if (el === null || length === 0) return
    el.currentTime = Math.min(length, Math.max(0, to))
    setTime(el.currentTime)
  }
  const onKeys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const onBar = e.target instanceof HTMLInputElement
    if (e.key === 'ArrowRight') seek(time + JUMP)
    else if (e.key === 'ArrowLeft') seek(time - JUMP)
    else if (e.key === ' ' && onBar) toggle()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const Icon = playing ? PauseIcon : PlayIcon
  const bars = (
    <svg
      key={drawn ? 'shape' : 'dots'}
      aria-hidden
      width="100%"
      height={HEIGHT}
      className="animate-in fade-in block duration-160"
    >
      <path d={path} fill="currentColor" />
    </svg>
  )
  return (
    <div className="px-3.5 py-3" onKeyDownCapture={onKeys}>
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onError={onError}
        onDurationChange={(e) => {
          const { duration } = e.currentTarget
          setLength(Number.isFinite(duration) ? duration : 0)
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(e) => {
          // Heard to the end, it is ready to play again.
          e.currentTarget.currentTime = 0
          setPlaying(false)
          setTime(0)
        }}
      />
      <p className="mb-2 flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={name}>
          {name}
        </span>
        <span className="text-faint flex-none text-xs tabular-nums">
          {clock(time)}
          {length > 0 && ` / ${total}`}
        </span>
      </p>
      <div className="flex items-center gap-3">
        <IconButton
          label={`${playing ? 'Pause' : 'Play'} ${name}`}
          size="icon-lg"
          tip={false}
          variant="default"
          onClick={toggle}
        >
          <Icon
            key={playing ? 'pause' : 'play'}
            className={cn('swap-in fill-current', !playing && 'translate-x-px')}
          />
        </IconButton>
        <div className="min-w-0 flex-1">
          <SeekBar
            label={`Position in ${name}`}
            max={length}
            value={time}
            format={(v) => `${clock(v)} of ${total}`}
            onSeek={seek}
          >
            <div ref={box} className="text-label/60 absolute inset-0">
              {bars}
            </div>
            <div
              className="text-foreground absolute inset-0"
              style={{
                clipPath: `inset(0 ${length === 0 ? 100 : 100 - (time / length) * 100}% 0 0)`,
              }}
            >
              {bars}
            </div>
          </SeekBar>
        </div>
      </div>
    </div>
  )
}

/** A sound not there to play: being read, not found, or of a kind this Mac can't play. */
function Silent({ name, reason }: { name: string; reason: string | null }) {
  return (
    <div className="px-3.5 py-3" title={reason ?? undefined}>
      <p className="mb-2 truncate text-sm font-medium">{name}</p>
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'bg-active text-faint grid size-8 flex-none place-items-center rounded-lg',
            reason === null && 'animate-pulse motion-reduce:animate-none'
          )}
        >
          {reason !== null && <VolumeOffIcon className="size-4" />}
        </span>
        <p className="text-faint min-w-0 flex-1 truncate text-xs">{reason ?? 'Loading…'}</p>
      </div>
    </div>
  )
}

function Sound({ caption, file }: AudioBlock['items'][number]) {
  const { image, imageFailed } = useBlockActions()
  const [broken, setBroken] = useState<string | null>(null)
  const shot: Shot = image === undefined ? { state: 'ready', url: file } : image(file)
  const base = file.split('/').at(-1) ?? file
  const name = caption ?? base
  if (shot.state === 'loading') return <Silent name={name} reason={null} />
  if (shot.state === 'missing')
    return (
      <Silent
        name={name}
        reason={/no file/i.test(shot.reason) ? `${base} was not found` : shot.reason}
      />
    )
  // `shot:` failing is not the last word: the file is then read whole, or says why not.
  if (broken === shot.url && !shot.url.startsWith('shot:'))
    return <Silent name={name} reason={`logit can’t play ${base}`} />
  return (
    <Player
      key={shot.url}
      name={name}
      url={shot.url}
      onError={() => {
        setBroken(shot.url)
        imageFailed?.(file)
      }}
    />
  )
}

/** Sounds, one player each, in one card. */
export function Audio({ items, title }: Omit<AudioBlock, 'kind'>) {
  return (
    <section>
      {has(title) && <BlockHead>{title}</BlockHead>}
      <div className={cn(CARD, 'divide-border divide-y')}>
        {items.map((s, i) => (
          // oxlint-disable-next-line no-array-index-key -- sounds are in order and may repeat
          <Sound key={i} {...s} />
        ))}
      </div>
    </section>
  )
}
