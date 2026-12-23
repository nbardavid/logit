import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The theme's own keys (styles.css `@theme`), so `shadow-[…]` replaces `shadow-popover`,
// `h-bar` is a height and `text-2xs` a size (not a colour). Colours and the other t-shirt
// sizes are recognised already.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['folder', 'touch'],
      shadow: [
        'popover',
        'dialog',
        'composer',
        'composer-focus',
        'sheet',
        'pill',
        'knob',
        'hairline',
      ],
      spacing: ['bar', 'gap'],
      text: ['2xs', 'mono', 'title', 'touch-xs', 'touch', 'touch-lg', 'touch-title'],
    },
  },
})

export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs))
