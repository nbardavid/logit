// A clip that says what it shows: under its picture, the sentence of the moment, then a line
// cut into its moments. It plays once by itself, silent, when it comes into view, holds its
// picture where a note takes longer to read than its moment lasts, and stops on its last one.
// One tells at a time. Under reduced motion nothing plays: it is stepped through, in stills.
import { ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, RotateCcwIcon } from 'lucide-react'
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { IconButton } from '@/components/ui/icon-button'
import { Pressable } from '@/components/ui/pressable'
import { SeekBar } from '@/components/ui/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { ClipNote } from './types'

import { beat, filmTime, type Moment, momentAt, momentsOf, stillOf } from './moments'
import { clock } from './waveform'

const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The one telling its story now, and those in view that wait for it to be done. */
const stage = { now: null as (() => void) | null, waiting: new Set<() => void>() }

/** Clips watched, or stopped, since the window opened: they never start by themselves again. */
const watched = new Set<string>()
/** Each clip's shape once known, so one drawn again takes its room at once. */
const shapes = new Map<string, number>()
/** A `data:` URL is the whole film: too heavy a key to keep. */
const keyOf = (src: string, notes: readonly ClipNote[]) =>
  `${src.length}${src.slice(-80)}${notes.map((n) => n.text).join('\n')}`

/** What the viewer's own keys do to the clip it shows. */
export interface ClipKeys {
  toggle: () => void
  step: (by: 1 | -1) => void
}

function useFilm(src: string, notes: readonly ClipNote[], from: number | undefined) {
  const film = useRef<HTMLVideoElement>(null)
  const key = keyOf(src, notes)
  const calm = isCalm()
  const [length, setLength] = useState(0)
  const [shape, setShape] = useState(() => shapes.get(key))
  const [playing, setPlaying] = useState(false)
  // The watcher's clock: a ref the loop moves. The bar follows it at each picture through
  // `--at`; the rest is drawn again only when the moment or the second changes.
  const at = useRef(from ?? 0)
  const bar = useRef<HTMLDivElement>(null)
  const [time, setTime] = useState(from ?? 0)
  const follow = () => bar.current?.style.setProperty('--at', `${at.current}`)
  const moments = useMemo(() => momentsOf(notes, length), [notes, length])
  const whole = moments.at(-1)?.end ?? 0

  /** Stops where it is. A stable identity: it is this clip's place on the stage. */
  const [pause] = useState(() => () => {
    setPlaying(false)
    film.current?.pause()
    if (stage.now !== pauseRef.current) return
    stage.now = null
    for (const next of stage.waiting) {
      stage.waiting.delete(next)
      next()
      break
    }
  })
  const pauseRef = useRef(pause)

  const goTo = (to: number, list = moments) => {
    const m = list[momentAt(list, to)]
    at.current = to
    setTime(to)
    follow()
    if (film.current !== null && m !== undefined) film.current.currentTime = filmTime(m, to)
  }
  const play = () => {
    if (calm) return
    if (stage.now !== pause) {
      const before = stage.now
      stage.now = pause
      before?.()
    }
    if (length > 0 && at.current >= whole) goTo(0)
    setPlaying(true)
  }
  /** Stopped by the user: it does not start again on its own. */
  const stop = () => {
    watched.add(key)
    pause()
  }
  const jump = (i: number) => {
    const m = moments[Math.max(0, Math.min(moments.length - 1, i))]
    if (m === undefined) return
    goTo(calm ? stillOf(m) : m.start)
    play()
  }
  const index = momentAt(moments, time)
  const step = (by: 1 | -1) => jump(index + by)
  const toggle = () => {
    if (calm) step(1)
    else if (playing) stop()
    else play()
  }

  useLayoutEffect(() => {
    bar.current?.style.setProperty('--at', `${at.current}`)
  }, [])
  useEffect(() => {
    const el = film.current
    if (!playing || el === null) return
    let last = performance.now()
    let drawn = at.current
    let frame = requestAnimationFrame(function tick(now) {
      const dt = Math.min(0.1, Math.max(0, now - last) / 1000)
      last = now
      frame = requestAnimationFrame(tick)
      // Not loaded yet, it is at 0 whatever `from` says.
      if (el.readyState === 0 || el.seeking) return
      const next = beat(moments, at.current, dt, el.currentTime, el.ended)
      at.current = next.watched
      bar.current?.style.setProperty('--at', `${next.watched}`)
      if (
        next.over ||
        Math.floor(next.watched) !== Math.floor(drawn) ||
        momentAt(moments, next.watched) !== momentAt(moments, drawn)
      ) {
        drawn = next.watched
        setTime(drawn)
      }
      if (next.over) {
        watched.add(key)
        pause()
      } else if (next.held) el.pause()
      else if (el.paused && !el.ended)
        el.play().catch((error: unknown) => {
          // Refused (a phone saving its battery): it waits for its button.
          if (error instanceof DOMException && error.name === 'NotAllowedError') pause()
        })
    })
    // Out of sight the loop sleeps: the film would run past its notes.
    const away = () => document.hidden && el.pause()
    document.addEventListener('visibilitychange', away)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', away)
    }
  }, [playing, moments, key, pause])

  // Gone from the page, it leaves the stage to the next.
  useEffect(() => pause, [pause])

  const onLoadedMetadata = (el: HTMLVideoElement) => {
    const known = Number.isFinite(el.duration) ? el.duration : 0
    setLength(known)
    if (el.videoHeight > 0) {
      const ratio = el.videoWidth / el.videoHeight
      shapes.set(key, ratio)
      setShape(ratio)
    }
    const list = momentsOf(notes, known)
    const first = list[0]
    if (calm && from === undefined && first !== undefined) goTo(stillOf(first), list)
    else if (at.current > 0) goTo(at.current, list)
  }
  return {
    bar,
    calm,
    film,
    index,
    jump,
    key,
    moments,
    now: () => at.current,
    onDurationChange: (el: HTMLVideoElement) =>
      setLength(Number.isFinite(el.duration) ? el.duration : 0),
    onLoadedMetadata,
    over: !playing && time >= whole,
    pause,
    play,
    playing,
    shape,
    step,
    stop,
    time,
    toggle,
    whole,
  }
}

type Film = ReturnType<typeof useFilm>

function Picture({
  alt,
  className,
  film: f,
  onError,
  src,
  style,
}: {
  film: Film
  src: string
  alt: string
  className?: string
  style?: React.CSSProperties
  onError?: () => void
}) {
  return (
    <video
      ref={f.film}
      src={src}
      aria-label={alt}
      muted
      playsInline
      preload="auto"
      onError={onError}
      onLoadedMetadata={(e) => f.onLoadedMetadata(e.currentTarget)}
      onDurationChange={(e) => f.onDurationChange(e.currentTarget)}
      className={className}
      style={style}
    />
  )
}

/** What the moment says. Every note takes the same place, so the longest sets its height once. */
function Sentence({ className, film: { index, moments } }: { film: Film; className: string }) {
  return (
    <span className={cn('grid', className)}>
      {moments.map((m, i) => (
        <span
          key={m.start}
          aria-hidden={i !== index}
          className={cn(
            'min-w-0 break-words [grid-area:1/1]',
            i === index ? 'swap-in text-foreground select-text' : 'invisible'
          )}
        >
          {m.text}
        </span>
      ))}
    </span>
  )
}

/** Play (or the steps between stills), the moments, and the time. */
function Bar({ alt, film: f }: { film: Film; alt: string }) {
  const { calm, index, moments, playing, time, whole } = f
  let act = { Icon: PlayIcon, name: 'Play' }
  if (playing) act = { Icon: PauseIcon, name: 'Pause' }
  else if (f.over) act = { Icon: RotateCcwIcon, name: 'Play again' }
  const onKeys = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const onBar = e.target instanceof HTMLInputElement
    if (e.key === 'ArrowRight') f.step(1)
    else if (e.key === 'ArrowLeft') f.step(-1)
    else if (e.key === ' ' && onBar) f.toggle()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const share = (seconds: number) => `${whole === 0 ? 0 : (seconds / whole) * 100}%`
  return (
    <div className="flex items-center gap-2" onKeyDownCapture={onKeys}>
      {calm ? (
        <span className="-ml-1 flex flex-none">
          <IconButton
            label="Previous moment"
            disabled={index === 0}
            tipSide="top"
            onClick={() => f.step(-1)}
          >
            <ChevronLeftIcon />
          </IconButton>
          <IconButton
            label="Next moment"
            disabled={index === moments.length - 1}
            tipSide="top"
            onClick={() => f.step(1)}
          >
            <ChevronRightIcon />
          </IconButton>
        </span>
      ) : (
        <IconButton label={act.name} className="-ml-1" tipSide="top" onClick={f.toggle}>
          <act.Icon key={act.name} className={cn('swap-in', !f.over && 'fill-current')} />
        </IconButton>
      )}
      <div ref={f.bar} className="min-w-0 flex-1">
        <SeekBar
          label={`Moment in ${alt}`}
          max={whole}
          value={time}
          format={(v) => {
            const i = momentAt(moments, v)
            return `${i + 1} of ${moments.length}: ${moments[i]?.text ?? ''}`
          }}
          onSeek={(v) => f.jump(momentAt(moments, v))}
        >
          {moments.map((m, i) => (
            <Tooltip key={m.start}>
              <TooltipTrigger
                render={<span />}
                className="group/moment absolute inset-y-0 flex items-center pr-0.5 last:pr-0"
                style={{ left: share(m.start), width: share(m.end - m.start) }}
              >
                <span
                  className={cn(
                    'relative w-full overflow-hidden rounded-full transition-[height] duration-120 ease-out',
                    'group-hover/moment:h-2',
                    i === index ? 'bg-label h-1.5' : 'bg-line-strong h-1'
                  )}
                >
                  <span
                    className="bg-foreground absolute inset-y-0 left-0"
                    style={{ width: filled(m) }}
                  />
                </span>
              </TooltipTrigger>
              <TooltipContent
                side="top"
                sideOffset={2}
                className="items-baseline whitespace-normal"
              >
                <span className="tabular-nums opacity-60">{clock(m.start)}</span>
                {m.text}
              </TooltipContent>
            </Tooltip>
          ))}
        </SeekBar>
      </div>
      <span className="text-faint flex-none text-xs tabular-nums">
        {calm ? `${index + 1} / ${moments.length}` : `${clock(time)} / ${clock(whole)}`}
      </span>
    </div>
  )
}

/** How much of `m` is behind the watcher, as CSS works it out from `--at`. */
const filled = (m: Moment) =>
  `clamp(0%, calc((var(--at, 0) - ${m.start}) / ${m.end - m.start} * 100%), 100%)`

/** In a chat or a page: the picture opens it larger, from where it is. */
export function NotedClip({
  alt,
  className,
  notes,
  onError,
  onOpen,
  src,
}: {
  src: string
  /** What it is of: its caption. */
  alt: string
  notes: readonly ClipNote[]
  className?: string
  onError?: () => void
  onOpen: ((at: number, from: HTMLButtonElement) => void) | null
}) {
  const f = useFilm(src, notes, undefined)
  const { film, key, pause } = f

  // It starts once it is really looked at, waits its turn, and stops when scrolled away.
  const start = useRef(f.play)
  useEffect(() => {
    start.current = f.play
  })
  useEffect(() => {
    const el = film.current
    if (el === null || isCalm()) return
    const begin = () => {
      if (watched.has(key)) return
      if (stage.now === null) start.current()
      else stage.waiting.add(begin)
    }
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting === true) begin()
        else {
          stage.waiting.delete(begin)
          pause()
        }
      },
      { threshold: 0.5 }
    )
    seen.observe(el)
    return () => {
      stage.waiting.delete(begin)
      seen.disconnect()
    }
  }, [film, key, pause])

  return (
    <figure className="min-w-0">
      <Pressable
        look="picture"
        disabled={onOpen === null}
        className={cn('frame bg-chrome overflow-hidden rounded-lg', className)}
        aria-label={`${alt}: view larger`}
        onClick={(e) => {
          f.stop()
          onOpen?.(f.over ? 0 : f.now(), e.currentTarget)
        }}
      >
        <Picture
          film={f}
          src={src}
          alt={alt}
          onError={onError}
          className="block max-h-[460px] w-full object-contain"
          style={{ aspectRatio: f.shape ?? 1.6 }}
        />
      </Pressable>
      <figcaption className="mt-2.5">
        <Sentence film={f} className="text-sm leading-5" />
        <Bar film={f} alt={alt} />
      </figcaption>
    </figure>
  )
}

/** In the viewer: the clip as large as it fits, what its moment says as a subtitle under it. */
export function LargeClip({
  alt,
  at,
  keys,
  notes,
  src,
}: {
  src: string
  alt: string
  notes: readonly ClipNote[]
  at: number | undefined
  keys: RefObject<ClipKeys | null>
}) {
  const f = useFilm(src, notes, at)
  useImperativeHandle(keys, () => ({ step: f.step, toggle: f.toggle }))

  const start = useRef(f.play)
  useEffect(() => start.current(), [])
  return (
    <div className="flex h-full w-full flex-col">
      <Pressable
        data-room
        className="animate-in fade-in grid min-h-0 w-full flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center duration-160 ease-out"
        aria-label={f.playing ? 'Pause' : 'Play'}
        tabIndex={-1}
        onClick={f.toggle}
      >
        <Picture
          film={f}
          src={src}
          alt={alt}
          className="frame block max-h-full max-w-full rounded-lg"
        />
      </Pressable>
      <Sentence film={f} className="mt-3 text-center text-base leading-6 text-pretty" />
      <Bar film={f} alt={alt} />
    </div>
  )
}
