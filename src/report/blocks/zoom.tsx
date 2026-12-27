// A screen shown larger, in a modal over the whole window: Esc or a click outside closes,
// ← → turns the pair (or steps, without one), ↑ ↓ steps through the flow. Where the surface
// takes them, notes are pinned on it (C), and one of several options is picked from it (↩).
// On the phone it takes the whole screen: a swipe goes to the next one, down (or ×) closes.
import { MessageSquarePlusIcon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { Kbd } from '@/components/ui/kbd'
import { Pressable } from '@/components/ui/pressable'
import { Segmented } from '@/components/ui/segmented'
import { useBack } from '@/lib/back'
import { boxOf, growPicture, pickedPicture } from '@/lib/motion'
import { useClosing } from '@/lib/presence'
import { isTouch, useSwipe } from '@/lib/touch'
import { cn } from '@/lib/utils'

import type { ScreenStep } from './types'

import { isClip } from './media'
import { type ClipKeys, LargeClip } from './noted-clip'
import { type Pin, Pins, written } from './pins'
import { has, type Zoom } from './primitives'

/** A screen with the notes pinned on it, as the surface puts them in the chat. */
export interface Annotated {
  caption: string
  /** Which one of a before/after pair. */
  side?: 'before' | 'after'
  /** Its file, when the screen was named by its path. */
  file?: string
  url: string
  pins: Pin[]
}

/** The notes of every screen annotated in one opening of the viewer, in the flow's order. */
export function annotated(zoom: Zoom, notes: Readonly<Record<string, Pin[]>>): Annotated[] {
  return zoom.steps.flatMap((step, i) =>
    (['before', 'after'] as const).flatMap((side) => {
      const url = step[side]
      const pins = written(notes[`${i}:${side}`] ?? [])
      if (url === undefined || pins.length === 0) return []
      const pair = has(step.before) && has(step.after)
      const file = zoom.files?.[i]?.[side]
      return [
        {
          caption: step.caption,
          pins,
          url,
          ...(pair && { side }),
          ...(file !== undefined && { file }),
        },
      ]
    })
  )
}

/** The next step that has a screen, on the same side when it has it. */
function stepTo(steps: readonly ScreenStep[], zoom: Zoom, by: 1 | -1): Zoom | null {
  for (let i = zoom.step + by; i >= 0 && i < steps.length; i += by) {
    const s = steps[i]
    if (s === undefined) continue
    if (has(s[zoom.side])) return { ...zoom, step: i }
    const other = zoom.side === 'before' ? 'after' : 'before'
    if (has(s[other])) return { ...zoom, side: other, step: i }
  }
  return null
}

/** What a swipe goes to: the other side of a pair first, then the next step. */
export function beyond(steps: readonly ScreenStep[], zoom: Zoom, by: 1 | -1): Zoom | null {
  const other = by === 1 ? 'after' : 'before'
  if (zoom.side !== other && has(steps[zoom.step]?.[other])) return { ...zoom, side: other }
  // A pair is entered by its near side.
  const next = stepTo(steps, { ...zoom, side: by === 1 ? 'before' : 'after' }, by)
  return next
}

const NONE: Pin[] = []

/** Where a screen stands whole, in the middle: one cell of the room's own size, so that what is
 * in it can be held to it (WebKit gives `max-h-full` nothing to hold to in an `auto` row). */
const ROOM =
  'grid h-full w-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center'

export function ZoomedShot({
  onAnnotate,
  onClose,
  onPick,
  onZoom,
  zoom,
}: {
  zoom: Zoom
  onZoom: (zoom: Zoom) => void
  onClose: () => void
  /** Takes the notes pinned on the screens; absent, they can't be annotated. */
  onAnnotate?: (shots: Annotated[]) => void
  /** The screens are options to choose from: picks the one shown (its step). */
  onPick?: (step: number) => void
}) {
  const [actual, setActual] = useState(false)
  // Opens on the screen itself: no control lights up under the pointer that opened it.
  const body = useRef<HTMLDivElement>(null)
  const film = useRef<ClipKeys>(null)
  const picture = useRef<HTMLImageElement>(null)
  // Notes by screen: they stay while the viewer goes from one to the next.
  const [notes, setNotes] = useState<Record<string, Pin[]>>({})
  const [noting, setNoting] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  // Closing with notes not sent asks once more, in place.
  const [leaving, setLeaving] = useState(false)
  const at = `${zoom.step}:${zoom.side}`
  // The tile's own picture grows into its place here, and goes back into the tile.
  const tile = useRef<{ at: string; el: HTMLImageElement | HTMLVideoElement } | null>(null)
  const grow = useCallback((back: boolean) => {
    const from = tile.current
    const room = body.current?.querySelector('[data-room]')
    if (from === null || !room) return
    growPicture(from.el, boxOf(room), back, room.querySelector<HTMLElement>('img, video'))
  }, [])
  const opened = useRef(at)
  const place = useCallback(
    (el: HTMLDivElement | null) => {
      body.current = el
      if (el === null || tile.current !== null) return
      const picked = pickedPicture()
      if (picked === null) return
      tile.current = { at: opened.current, el: picked }
      grow(false)
    },
    [grow]
  )
  const closing = useClosing()
  const whole = !actual && tile.current?.at === at
  const returns = useRef(whole)
  returns.current = whole
  useEffect(() => {
    if (closing && returns.current) grow(true)
  }, [closing, grow])
  const touch = isTouch()
  const hasNotes = annotated(zoom, notes).length > 0
  const tryClose = () => {
    if (hasNotes && !leaving) setLeaving(true)
    else onClose()
  }
  // The system's back: asked once more over notes, as Esc is.
  useBack(touch && !closing && !leaving, tryClose)
  useBack(touch && !closing && leaving, onClose)
  const swipe = useSwipe({
    down: tryClose,
    moved: () => body.current?.querySelector<HTMLElement>('[data-swiped]') ?? null,
    off: !touch || actual || noting,
    side: (by, dry) => {
      const next = beyond(zoom.steps, zoom, by)
      if (next === null) return false
      if (!dry) {
        setLeaving(false)
        onZoom({ ...next, at: undefined })
      }
      return true
    },
  })
  const screen = zoom.steps[zoom.step]
  if (screen === undefined) return null
  const src = screen[zoom.side]
  const sides = (['before', 'after'] as const).filter((s) => has(screen[s]))
  const steps = zoom.steps.length
  const spot = `${zoom.step}:${zoom.side}`
  const clip = src !== undefined && isClip(src)
  // A clip with notes has its own moments to go through, and its own keys for them.
  const notesOf = clip && sides.length === 1 ? (screen.notes ?? []) : []
  const told = notesOf.length > 0
  const canNote = onAnnotate !== undefined && src !== undefined && !clip
  const shots = annotated(zoom, notes)
  const count = shots.reduce((n, s) => n + s.pins.length, 0)
  const go = (next: Zoom) => {
    setActual(false)
    setEditing(null)
    setLeaving(false)
    onZoom({ ...next, at: undefined })
  }
  const toggle = () => {
    setEditing(null)
    setNoting(!noting)
  }
  const send = () => {
    if (count === 0 || onAnnotate === undefined) return
    onAnnotate(shots)
    onClose()
  }
  const pick = () => {
    onPick?.(zoom.step)
    onClose()
  }

  let hint = ''
  if (leaving)
    hint = `${touch ? 'Closing' : 'Esc'} again drops ${count === 1 ? 'the note' : `${count} notes`}`
  else if (noting && canNote)
    hint = `${touch ? 'Tap' : 'Click'} where it matters, then say what should change`
  else if (!touch)
    hint = [
      told && '↑ ↓ moments',
      told && 'Space plays',
      sides.length > 1 && '← → before / after',
      steps > 1 && (sides.length > 1 ? '↑ ↓ steps' : `← → ${onPick ? 'options' : 'steps'}`),
    ]
      .filter((h) => h !== false)
      .join(' · ')
  const pair = sides.length > 1 && (
    <Segmented
      touch={touch}
      label="Before or after"
      options={[
        { label: 'Before', value: 'before' },
        { label: 'After', value: 'after' },
      ]}
      value={zoom.side}
      onChange={(side) => go({ ...zoom, side })}
    />
  )
  const act = (
    <>
      {count > 0 && (
        <Button size={touch ? 'touch' : 'default'} className="swap-in" onClick={send}>
          Add {count === 1 ? 'the note' : `${count} notes`} to the chat
          {!touch && <Kbd onInk>⌘↩</Kbd>}
        </Button>
      )}
      {onPick && count === 0 && (
        <Button size={touch ? 'touch' : 'default'} className="swap-in" onClick={pick}>
          Pick this one
          {!touch && <Kbd onInk>↩</Kbd>}
        </Button>
      )}
    </>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && tryClose()}>
      <DialogContent
        initialFocus={body}
        data-swipe-own
        className={cn(
          '@container/zoom [--from:1]',
          touch
            ? 'pt-safe pb-safe top-0 left-0 h-full w-full translate-x-0 rounded-none border-0'
            : 'top-[4vh] h-[92vh] w-[min(1400px,calc(100%-64px))]'
        )}
        aria-label={`Step ${zoom.step + 1}: ${screen.caption}, ${zoom.side}`}
        onKeyDown={(e) => {
          const { key } = e
          const plain = !e.metaKey && !e.ctrlKey && !e.altKey
          let next: Zoom | null = null
          if (key === 'Escape') tryClose()
          else if (key === 'Enter' && e.metaKey) send()
          else if (key === 'Backspace' && e.metaKey) {
            // Skips the question under it: never from here.
          } else if (key === 'Enter' && onPick && !(e.target as Element).closest('button')) pick()
          else if (key === 'c' && plain && canNote) toggle()
          else if (told && (key === 'ArrowUp' || key === 'ArrowDown'))
            film.current?.step(key === 'ArrowDown' ? 1 : -1)
          else if (told && key === ' ') {
            // A button in focus keeps its Space.
            if ((e.target as Element).closest('button')) return
            film.current?.toggle()
          } else if (key === ' ' && clip && !(e.target as Element).closest('button, video')) {
            const video = body.current?.querySelector('video')
            if (video?.paused === true) video.play().catch(() => {})
            else video?.pause()
          } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
            const other = sides.find((s) => s !== zoom.side)
            next =
              other === undefined
                ? stepTo(zoom.steps, zoom, key === 'ArrowRight' ? 1 : -1)
                : { ...zoom, side: other }
          } else if (key === 'ArrowUp' || key === 'ArrowDown') {
            next = stepTo(zoom.steps, zoom, key === 'ArrowDown' ? 1 : -1)
          } else return
          // Its keys go no further (Esc would stop a working chat, ⌘↩ answer its question).
          e.preventDefault()
          e.stopPropagation()
          if (next !== null) go(next)
        }}
      >
        <div
          className={cn(
            'border-border flex flex-none items-center gap-2 border-b pr-2 pl-4',
            touch ? 'h-12' : 'h-bar'
          )}
        >
          <span className="text-faint flex-none text-sm tabular-nums">
            {zoom.step + 1}
            {steps > 1 && <span className="text-label">/{steps}</span>}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={screen.caption}>
            {screen.caption}
          </span>
          <span
            key={hint}
            role="status"
            className={cn(
              'swap-in flex-none truncate text-xs',
              leaving ? 'text-critical-ink' : 'text-faint hidden @min-[640px]/zoom:inline',
              touch && 'hidden'
            )}
          >
            {hint}
          </span>
          {!touch && pair}
          {canNote &&
            (touch ? (
              <IconButton
                label="Comment"
                size="icon-touch"
                variant="touch"
                tip={false}
                aria-pressed={noting}
                className="aria-pressed:bg-active"
                onClick={toggle}
              >
                <MessageSquarePlusIcon />
              </IconButton>
            ) : (
              <Button variant="ghost" aria-pressed={noting} onClick={toggle}>
                <MessageSquarePlusIcon />
                Comment
                <Kbd>C</Kbd>
              </Button>
            ))}
          {!touch && act}
          {touch ? (
            <IconButton
              label="Close"
              size="icon-touch"
              variant="touch"
              tip={false}
              onClick={tryClose}
            >
              <XIcon />
            </IconButton>
          ) : (
            <span className="text-faint flex-none pr-2 text-xs">Esc closes</span>
          )}
        </div>
        {/* Fitted whole (the thumbnail crops it); a click shows it at its own size. */}
        <div
          ref={place}
          tabIndex={-1}
          {...swipe}
          className={cn(
            'min-h-0 flex-1 overflow-auto outline-none',
            touch ? 'p-3' : 'p-6',
            // Its own fingers move it; two still pinch the page.
            touch && !actual && 'touch-pinch-zoom overflow-hidden',
            !actual && 'grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]'
          )}
        >
          {told && src !== undefined && (
            <LargeClip
              key={spot}
              src={src}
              alt={screen.caption}
              notes={notesOf}
              at={zoom.at}
              keys={film}
            />
          )}
          {clip && !told && (
            <div data-room data-swiped className={ROOM}>
              <video
                key={spot}
                src={src}
                aria-label={screen.caption}
                controls
                autoPlay={!matchMedia('(prefers-reduced-motion: reduce)').matches}
                muted
                loop
                playsInline
                className="frame animate-in fade-in block max-h-full max-w-full rounded-lg duration-160 ease-out"
              />
            </div>
          )}
          {src !== undefined && !clip && (
            <div
              data-room={actual ? undefined : ''}
              data-swiped
              className={cn('relative', actual ? 'w-max min-w-full' : 'h-full w-full')}
            >
              <Pressable
                look="picture"
                className={cn(!actual && ROOM)}
                aria-label={actual ? 'Fit to the window' : 'Show at actual size'}
                aria-pressed={actual}
                onClick={() => setActual(!actual)}
              >
                <img
                  key={spot}
                  ref={picture}
                  src={src}
                  alt={zoom.side === 'before' ? 'Before' : 'After'}
                  draggable={false}
                  className={cn(
                    'frame animate-in fade-in mx-auto block rounded-lg duration-160 ease-out',
                    actual ? 'max-w-none' : 'max-h-full max-w-full'
                  )}
                />
              </Pressable>
              {noting && canNote && (
                <Pins
                  key={spot}
                  picture={picture}
                  pins={notes[spot] ?? NONE}
                  editing={editing}
                  onEdit={setEditing}
                  onChange={(pins) => {
                    setLeaving(false)
                    setNotes((all) => ({ ...all, [spot]: pins }))
                  }}
                />
              )}
            </div>
          )}
        </div>
        {touch && (hint !== '' || pair !== false || count > 0 || onPick !== undefined) && (
          <div className="flex flex-none flex-col items-center gap-2 px-4 pt-2 pb-2">
            {hint !== '' && (
              <span
                key={hint}
                role="status"
                className={cn(
                  'swap-in text-touch-xs text-center',
                  leaving ? 'text-critical-ink' : 'text-label'
                )}
              >
                {hint}
              </span>
            )}
            {pair}
            {act}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
