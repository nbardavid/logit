import { ChevronsUpDownIcon } from 'lucide-react'

import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './menu'

/** The outline trigger a list of values or a picker opens from. */
export const selectTrigger =
  'border-border bg-background hover:border-line-strong data-popup-open:border-line-strong inline-flex h-7 min-w-[132px] items-center gap-2 rounded-lg border pr-1.5 pl-2.5 text-sm transition-[border-color,background-color] duration-120 ease-out outline-none'

/** A list of values, as a menu under an outline trigger. */
export function SelectMenu({
  label,
  onChange,
  options,
  value,
}: {
  options: string[]
  value: string
  label: string
  onChange: (v: string) => void
}) {
  return (
    <Menu>
      <MenuTrigger className={selectTrigger} aria-label={label}>
        <span className="flex-1 text-left">{value}</span>
        <ChevronsUpDownIcon className="text-faint size-3" />
      </MenuTrigger>
      <MenuContent align="end" className="min-w-[160px]">
        <MenuRadioGroup value={value} onValueChange={(v: string) => onChange(v)}>
          {options.map((option) => (
            <MenuRadioItem key={option} value={option}>
              {option}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  )
}
