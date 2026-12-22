// Notes pinned on a zoomed screen: a click puts a numbered pin, its note is typed beside it.
import { Trash2Icon } from 'lucide-react'
import { type RefObject, useLayoutEffect, useState } from 'react'

import { cn } from '@/lib/utils'

/** A note at a point of the picture, as fractions of its width and height. */
export interface Pin {
  x: number
  y: number
  text: string
}

/** The pins with something said: an empty one was a stray click. */
export const written = (pins: readonly Pin[]) => pins.filter((p) => p.text.trim() !== '')

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Where the picture sits in its positioned parent, kept as it loads and the window resizes. */
function useBox(picture: RefObject<HTMLElement | null>): Box | null {
  const [box, setBox] = useState<Box | null>(null)
  useLayoutEffect(() => {
    const el = picture.current
    if (el === null) return
    const measure = () =>
      setBox({
        height: el.offsetHeight,
        left: el.offsetLeft,
        top: el.offsetTop,
        width: el.offsetWidth,
      })
    measure()
    const sizes = new ResizeObserver(measure)
    sizes.observe(el)
    if (el.offsetParent !== null) sizes.observe(el.offsetParent)
    return () => sizes.disconnect()
  }, [picture])
  return box
}

const within = (n: number) => Math.min(1, Math.max(0, n))

export function Pins({
  editing,
  onChange,
  onEdit,
  picture,
  pins,
}: {
  pins: readonly Pin[]
  onChange: (pins: Pin[]) => void
  /** The pin whose note is open, by its place. */
  editing: number | null
  onEdit: (index: number | null) => void
  /** The picture they sit on; its parent is positioned. */
  picture: RefObject<HTMLElement | null>
}) {
  const box = useBox(picture)
  if (box === null) return null
  const open = editing === null ? undefined : pins[editing]
  const done = () => {
    onChange(written(pins))
    onEdit(null)
  }
  return (
    <div className="absolute" style={box}>
      <button
        type="button"
        aria-label="Add a note where you click"
        // The mouse says where; the keyboard has no place to give, so it is not a tab stop.
        tabIndex={-1}
        className="absolute inset-0 cursor-crosshair"
        onClick={(e) => {
          const at = e.currentTarget.getBoundingClientRect()
          const kept = written(pins)
          onChange([
            ...kept,
            {
              text: '',
              x: within((e.clientX - at.left) / at.width),
              y: within((e.clientY - at.top) / at.height),
            },
          ])
          onEdit(kept.length)
        }}
      />
      {pins.map((p, i) => (
        <button
          type="button"
          // oxlint-disable-next-line no-array-index-key -- a pin is its number
          key={i}
          aria-label={`Note ${i + 1}: ${p.text}`}
          title={editing === i ? undefined : p.text}
          className="bg-foreground text-background border-background animate-in fade-in absolute grid size-6 -translate-1/2 place-items-center rounded-full border-2 text-xs font-semibold tabular-nums duration-160 ease-out"
          style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
          onClick={() => {
            const kept = written(pins)
            onChange(kept)
            onEdit(kept.indexOf(p) === -1 ? null : kept.indexOf(p))
          }}
        >
          {i + 1}
        </button>
      ))}
      {open !== undefined && editing !== null && (
        <div
          key={editing}
          className="absolute z-10 size-0"
          style={{ left: `${open.x * 100}%`, top: `${open.y * 100}%` }}
        >
          <div
            className={cn(
              'bg-popover shadow-popover animate-in fade-in absolute flex w-60 items-end gap-1 rounded-lg p-1.5 duration-160 ease-out',
              // It opens towards the middle of the picture, never past its edge.
              open.x > 0.5 ? 'right-4' : 'left-4',
              open.y > 0.5 ? 'bottom-3' : 'top-3'
            )}
          >
            <textarea
              // The note is what the click asked for: it takes the keys at once.
              // oxlint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              rows={1}
              value={open.text}
              placeholder="What should change here?"
              aria-label={`Note ${editing + 1}`}
              className="placeholder:text-label caret-tan field-sizing-content max-h-32 min-h-6 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-0.5 text-sm leading-5 outline-none"
              onChange={(e) =>
                onChange(pins.map((p, i) => (i === editing ? { ...p, text: e.target.value } : p)))
              }
              onKeyDown={(e) => {
                // ⌘↩ is the viewer's (it sends the notes); every other key is the field's.
                if (e.key === 'Enter' && e.metaKey) return
                e.stopPropagation()
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault()
                  done()
                }
              }}
            />
            <button
              type="button"
              aria-label="Remove this note"
              className="text-faint hover:bg-hover hover:text-foreground grid size-6 flex-none place-items-center rounded-md transition-colors duration-120 ease-out"
              onClick={() => {
                onChange(pins.filter((_, i) => i !== editing))
                onEdit(null)
              }}
            >
              <Trash2Icon className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
