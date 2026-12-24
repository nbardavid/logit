import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/**
 * What is clicked and is not a button: a whole row, a tile, a picture, a chip. With `Button`,
 * the only place a `<button>` is written. Pressed, it gives a little and springs back (`give`). It never imitates a button (a fill and a label is a
 * `Button`; an icon alone, an `IconButton`; words in a sentence, a `TextLink`).
 *
 * - no look: the element alone, laid out by the one component that names it.
 * - `row`: a line of a list in a panel, 32px, grey under the pointer.
 * - `option`: a line of a list driven by the arrows; `data-hot` is the one they are on.
 * - `line`: a quiet line of the transcript, 28px, no fill, its words ink under the pointer.
 * - `chip`: a small thing named in a line of text, 24px.
 * - `picture`: an image that opens larger.
 * - `touch-row`: the phone's row, 44px, grey under the thumb.
 */
const pressableVariants = cva('give text-left', {
  variants: {
    look: {
      'chip':
        '[--give:0.96] hover:bg-hover inline-flex h-6 max-w-full items-center gap-1.5 rounded-md px-1.5',
      'line':
        'text-muted-foreground hover:text-foreground flex h-7 max-w-full min-w-0 items-center gap-2.5 text-sm',
      'option': 'data-hot:bg-accent flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-sm',
      'picture':
        '[--give:0.97] block w-full cursor-zoom-in aria-pressed:cursor-zoom-out disabled:cursor-default',
      'row':
        'hover:bg-hover flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-sm disabled:cursor-default disabled:opacity-45',
      'touch-row':
        'active:bg-active flex h-11 w-full items-center gap-2.5 px-4 text-touch disabled:opacity-40',
    },
  },
})

export function Pressable({
  className,
  look,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof pressableVariants>) {
  return (
    <button
      type="button"
      data-slot="pressable"
      className={cn(pressableVariants({ look }), className)}
      {...props}
    />
  )
}
