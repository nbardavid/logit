import type { ComponentProps } from 'react'

import { Button } from './button'

type ButtonProps = ComponentProps<typeof Button>

/**
 * A button that is an icon alone: it always has a name (`label`), which is also its tooltip.
 * `tip` says something else (its shortcut); `false`, nothing: a menu opens from it, or it sits
 * in a strip that scrolls and would clip the tip. Ghost and 24px unless told otherwise.
 */
export function IconButton({
  label,
  size = 'icon-sm',
  tip = label,
  tipAlign,
  tipSide,
  variant = 'ghost',
  ...props
}: Omit<ButtonProps, 'aria-label' | 'size'> & {
  label: string
  size?: Extract<ButtonProps['size'], `icon${string}`>
  tip?: string | false
  tipSide?: 'top'
  tipAlign?: 'end'
}) {
  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      aria-label={label}
      data-tip={tip === false ? undefined : tip}
      data-tip-side={tipSide}
      data-tip-align={tipAlign}
      {...props}
    />
  )
}
