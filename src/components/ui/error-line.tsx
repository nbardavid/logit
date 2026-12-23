import { cn } from '@/lib/utils'

/** What failed, in one line under what was tried. Whole, never cut; `touch` on the phone. */
export function ErrorLine({
  className,
  touch = false,
  ...props
}: React.ComponentProps<'span'> & { touch?: boolean }) {
  return (
    <span
      role="alert"
      className={cn(
        'text-critical-ink animate-in block fade-in wrap-anywhere duration-160 ease-out',
        touch ? 'text-touch-xs' : 'text-xs',
        className
      )}
      {...props}
    />
  )
}
