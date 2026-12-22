import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/**
 * The app's buttons: flat fills, an 8px corner (`rounded-lg`), no shadow,
 * a press that shrinks a hair. Focus shows only from the keyboard: the base layer's inset tan
 * outline, like every other button.
 *
 * - `default`: the ink button, the one action that matters (Create, Allow, Open chat).
 * - `secondary`: the soft grey button (Deny, Run, Edit).
 * - `outline`: white with a hairline (Later).
 * - `ghost`: nothing at rest, grey under the pointer; with an `icon` size it is `.icon-btn`.
 * - `destructive`: the red fill for what cannot be undone.
 * - `merge`: GitHub's green, for Merge alone; no hover change while disabled.
 *
 * Two heights: 28px (`default`, `icon`), and 24px (`xs`, `icon-sm`) inside a row, a bar's
 * edge or a card's foot. A button never sets its own height, corner or text size.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color,scale] duration-120 select-none active:not-disabled:scale-[0.96] disabled:cursor-default disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    defaultVariants: { size: 'default', variant: 'default' },
    variants: {
      size: {
        'default': "h-7 px-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        'icon': 'size-7',
        'icon-sm': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
        // The phone's (src/mobile): room for a thumb.
        'touch': 'h-9 px-3.5 text-touch',
        'touch-lg': 'h-12 rounded-xl px-4 text-touch-lg font-semibold',
        'xs': "h-6 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
      },
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-line-ink',
        destructive: 'bg-critical hover:bg-critical/88 text-white',
        ghost:
          'text-faint hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground',
        link: 'text-foreground decoration-tan underline-offset-2 hover:underline',
        merge: 'bg-merge hover:not-disabled:bg-merge-hover text-white',
        outline: 'border-border bg-background hover:border-line-strong hover:bg-hover border',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-active',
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
