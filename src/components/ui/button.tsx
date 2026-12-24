import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/**
 * The app's buttons: flat fills, an 8px corner (`rounded-lg`), no shadow,
 * a press that shrinks a hair; but `lit`, `default` and `merge`, the ones that count, are 3D keys
 * (`.key`, styles.css). Focus shows only from the keyboard: the base layer's inset tan
 * outline, like every other button.
 *
 * - `lit`: the 3D key lit red, the next move (Send, Allow, Create); grey with nothing to send.
 * - `default`: the black lacquered key, the action that counts (Open chat, Stop, Save).
 * - `secondary`: the soft grey button (Deny, Run, Edit).
 * - `outline`: white with a hairline (Later).
 * - `ghost`: nothing at rest, grey under the pointer; with an `icon` size it is `.icon-btn`.
 * - `destructive`: the red fill for what cannot be undone.
 * - `merge`: GitHub's green, for Merge alone, a 3D key too.
 * - `quiet`: words alone, faint then ink, no fill (Skip, Show all, Stage all).
 *
 * Two heights: 28px (`default`, `icon`, and `sm`, small text for a bar's quiet facts), and
 * 24px (`xs`, `icon-sm`) inside a row, a bar's edge or a card's foot. `icon-xs` is the 20px
 * mark inside a tab, a pill (`icon-dot`, round) or a picture's corner. `icon-lg` is
 * the 32px one beside a bar as tall (a sound's Play). `inline` has no box.
 * A button never sets its own height, corner or text size. An icon alone is an `IconButton`.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color,scale] duration-120 select-none active:not-disabled:not-[.key]:scale-[0.96] disabled:cursor-default disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    defaultVariants: { size: 'default', variant: 'default' },
    variants: {
      size: {
        'default': "h-7 px-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        'icon': 'size-7',
        'icon-dot': "[--up:1px] size-5 rounded-full [&_svg:not([class*='size-'])]:size-3",
        // Beside a 32px bar: a sound's Play.
        'icon-lg': "size-8 [&_svg:not([class*='size-'])]:size-3.5",
        // The phone's: a round 44px target in a bar, and Send in the message field.
        'icon-send': "size-8.5 rounded-full [&_svg:not([class*='size-'])]:size-4.5",
        'icon-sm': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
        'icon-touch': "size-11 rounded-full [&_svg:not([class*='size-'])]:size-5.5",
        'icon-xs': "size-5 rounded-sm [&_svg:not([class*='size-'])]:size-3",
        'inline': 'gap-1 rounded-sm text-xs',
        'sm': "h-7 rounded-md px-2 text-xs font-normal [&_svg:not([class*='size-'])]:size-3.5",
        // The phone's (src/mobile): room for a thumb; `touch-field` stands beside a field.
        'touch': 'h-9 px-3.5 text-touch',
        'touch-field': 'h-11 rounded-xl px-4 text-touch font-semibold',
        'touch-lg': 'h-12 rounded-xl px-4 text-touch-lg font-semibold',
        'xs': "[--up:2px] h-6 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
      },
      variant: {
        default: 'key key-lacquer text-white',
        destructive: 'bg-critical hover:bg-critical/88 text-white',
        ghost:
          'text-faint hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground aria-pressed:bg-active aria-pressed:text-foreground data-popup-open:bg-hover data-popup-open:text-foreground',
        lit: 'key key-lit text-white disabled:opacity-100',
        merge: 'key key-merge text-white',
        outline: 'border-border bg-background hover:border-line-strong hover:bg-hover border',
        quiet: 'text-faint hover:text-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-active',
        // The phone's bars: ink at rest, grey under the thumb.
        touch: 'text-foreground active:bg-active active:not-disabled:scale-100',
      },
    },
  }
)

function Button({
  className,
  size = 'default',
  variant = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      className={cn(buttonVariants({ className, size, variant }))}
      data-slot="button"
      data-variant={variant}
      {...props}
    />
  )
}

export { Button, buttonVariants }
