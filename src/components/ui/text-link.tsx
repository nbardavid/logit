import { cn } from '@/lib/utils'

import { Pressable } from './pressable'

/**
 * Words that open something, in a sentence or a line of facts: the text's own size and ink, a
 * pale underline that darkens under the pointer. `quiet` shows it under the pointer only: a
 * title, an address, where the words already say they open.
 */
export function TextLink({
  className,
  quiet = false,
  ...props
}: React.ComponentProps<'button'> & { quiet?: boolean }) {
  return (
    <Pressable
      data-slot="text-link"
      className={cn(
        'decoration-line-strong enabled:hover:text-foreground enabled:hover:decoration-foreground underline-offset-[3px] transition-[color,text-decoration-color] disabled:cursor-default',
        quiet ? 'enabled:hover:underline' : 'enabled:underline',
        className
      )}
      {...props}
    />
  )
}
