import { cn } from '@/lib/utils'

/**
 * What folds: its height slides and it fades, so nothing under it jumps; shut, it is inert.
 * 180ms, or 300ms with no give (`glide`) for something that comes and goes by itself.
 * `inner` lays out what is inside.
 */
export function Collapse({
  children,
  className,
  glide = false,
  inner,
  open,
  ...props
}: React.ComponentProps<'div'> & { open: boolean; glide?: boolean; inner?: string }) {
  return (
    <div
      data-slot="collapse"
      className={cn(
        'grid transition-[grid-template-rows,opacity] motion-reduce:transition-[opacity]',
        glide ? 'duration-300 ease-glide' : 'duration-180 ease-in-out',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        className
      )}
      inert={!open}
      {...props}
    >
      <div className={cn('min-h-0 overflow-hidden', inner)}>{children}</div>
    </div>
  )
}
