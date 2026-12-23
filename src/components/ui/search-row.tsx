import { SearchIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

/** The search line at the top of a list, over a hairline; `lg` in ⌘P. It holds a bare field. */
export function SearchRow({
  className,
  size = 'default',
  ...props
}: React.ComponentProps<'label'> & { size?: 'default' | 'lg' }) {
  return (
    // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the field is its child
    <label
      data-slot="search-row"
      className={cn(
        'text-faint flex flex-none items-center border-b',
        size === 'lg'
          ? 'h-12 gap-2.5 px-4 [&_input]:text-md [&_svg]:size-4'
          : 'h-9 gap-2 px-3 [&_svg]:size-3.5',
        className
      )}
    >
      <SearchIcon className="flex-none" aria-hidden />
      {props.children}
    </label>
  )
}

/** In the list's place when nothing matches what was typed, or when there is nothing (`empty`). */
export function NoMatch({ empty, query }: { query: string; empty?: string }) {
  return (
    <div className="text-faint flex h-12 items-center px-2.5 text-sm">
      <span className="truncate">{empty ?? `No match for “${query.trim()}”`}</span>
    </div>
  )
}
