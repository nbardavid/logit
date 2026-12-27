// A question's options that have a picture, side by side over the whole window: small in the
// chat, they are compared and picked here. A picture opens alone, larger; the words pick.
import { XIcon } from 'lucide-react'
import { type CSSProperties, type ReactNode, useRef } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { useBack } from '@/lib/back'
import { useClosing } from '@/lib/presence'
import { isTouch } from '@/lib/touch'
import { cn } from '@/lib/utils'

import type { Question } from '../chat/model'

const COLUMNS = ['', '', '@min-[560px]/compare:grid-cols-2', '@min-[560px]/compare:grid-cols-3']

export function CompareOptions({
  onClose,
  picture,
  question,
  row,
  start,
}: {
  question: Question
  /** The option it was opened from: the keyboard starts there. */
  start: number
  picture: (n: number) => ReactNode
  row: (n: number) => ReactNode
  onClose: () => void
}) {
  const body = useRef<HTMLDivElement>(null)
  const touch = isTouch()
  const closing = useClosing()
  useBack(touch && !closing, onClose)
  const numbered = question.options.map((o, n) => ({ image: o.image, label: o.label, n }))
  const seen = numbered.filter((o) => o.image !== undefined)
  const plain = numbered.filter((o) => o.image === undefined)
  // Four read better two by two than in a strip.
  const columns = seen.length > 3 ? 2 : seen.length
  const rows = Math.ceil(seen.length / columns)
  // Every option in the window at once: what the bar, the words and the list leave them.
  // In a small window they keep a size worth comparing, and the list scrolls.
  const words = columns > 2 ? 100 : 72
  const tall = `max(240px, calc((92vh - ${110 + plain.length * 76}px) / ${rows} - ${words}px))`
  const option = (n: number) =>
    body.current?.querySelector<HTMLElement>(`[data-option="${n}"] [aria-checked]`)
  const step = (by: 1 | -1) => {
    const order = [...seen, ...plain].map((o) => o.n)
    const at = order.findIndex((n) => option(n) === document.activeElement)
    const to = order[at === -1 ? 0 : at + by]
    if (to !== undefined) option(to)?.focus()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        initialFocus={() => option(start) ?? body.current}
        data-swipe-own
        className={cn(
          '@container/compare',
          touch
            ? 'pt-safe pb-safe top-0 left-0 h-full w-full translate-x-0 rounded-none border-0'
            : 'top-[4vh] h-[92vh] w-[min(1800px,calc(100%-64px))]'
        )}
        aria-label={question.question}
        onKeyDown={(e) => {
          // Its keys go no further (Esc would stop a working chat, a digit pick under it).
          e.stopPropagation()
          const bare = !e.metaKey && !e.ctrlKey && !e.altKey
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1)
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1)
          // A digit goes to its option, never answers: ↩ does.
          else if (bare && /^[1-9]$/.test(e.key)) option(Number(e.key) - 1)?.focus()
          else return
          e.preventDefault()
        }}
      >
        <div
          className={cn(
            'border-border flex flex-none items-center gap-3 border-b pl-4',
            touch ? 'h-12 pr-2' : 'h-bar pr-4'
          )}
        >
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={question.question}>
            {question.question}
          </span>
          <span className="text-faint hidden flex-none text-xs @min-[640px]/compare:inline">
            ← → options · ↩ picks
          </span>
          {question.multiSelect && (
            <Button size={touch ? 'touch' : 'default'} onClick={onClose}>
              Done
            </Button>
          )}
          {!question.multiSelect && touch && (
            <IconButton
              label="Close"
              size="icon-touch"
              variant="touch"
              tip={false}
              onClick={onClose}
            >
              <XIcon />
            </IconButton>
          )}
          {!question.multiSelect && !touch && (
            <span className="text-faint flex-none text-xs">Esc closes</span>
          )}
        </div>
        <div ref={body} tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none">
          <div
            className="flex min-h-full flex-col justify-center gap-4 p-6 pointer-coarse:p-4"
            style={{ '--tall': tall } as CSSProperties}
          >
            <div className={cn('grid gap-4', COLUMNS[columns])}>
              {seen.map(({ label, n }) => (
                <div
                  key={label}
                  data-option={n}
                  className={cn(
                    'divide-border flex min-w-0 flex-col divide-y overflow-hidden rounded-lg border transition-[border-color] duration-160 ease-out',
                    'has-[[aria-checked=true]]:border-foreground *:[[aria-checked]]:flex-1 *:[[aria-checked]]:content-start',
                    // The keyboard is on the option, so the ring goes round its picture too.
                    'has-[[aria-checked]:focus-visible]:outline-ring *:[[aria-checked]]:outline-none has-[[aria-checked]:focus-visible]:outline-2 has-[[aria-checked]:focus-visible]:-outline-offset-2'
                  )}
                >
                  {picture(n)}
                  {row(n)}
                </div>
              ))}
            </div>
            {plain.length > 0 && (
              <div className="divide-border flex flex-col divide-y overflow-hidden rounded-lg border">
                {plain.map(({ label, n }) => (
                  <div key={label} data-option={n}>
                    {row(n)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
