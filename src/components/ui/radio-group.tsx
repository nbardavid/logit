import type { KeyboardEvent } from 'react'

import { Pressable } from './pressable'

/** How far an arrow moves in a group laid out on `columns`. */
const stepOf = (key: string, columns: number): number | undefined =>
  ({ ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns })[key]

/**
 * One choice among a few shown together. One tab stop; the arrows move through it and pick as
 * they go, or only move (`follow={false}`) when picking does more than choose (opens a file,
 * closes the popover): Enter picks there.
 */
export function RadioGroup({
  columns = 1,
  follow = true,
  label,
  onKeyDown,
  ...props
}: React.ComponentProps<'div'> & { label: string; follow?: boolean; columns?: number }) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e)
    const by = stepOf(e.key, columns)
    if (by === undefined || e.defaultPrevented) return
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')]
    // A single row leaves ↑ ↓ to what holds it.
    const row = columns > 1 && columns >= radios.length
    if (row && Math.abs(by) !== 1) return
    e.preventDefault()
    // What holds the group has its own arrows (a viewer's steps, a list): these are the group's.
    e.stopPropagation()
    const at = radios.findIndex((r) => r === document.activeElement)
    const to = Math.max(0, at) + by
    // A line wraps round; a grid stops at its edges.
    const next = columns === 1 || row ? radios[(to + radios.length) % radios.length] : radios[to]
    next?.focus()
    if (follow) next?.click()
  }
  return <div role="radiogroup" aria-label={label} onKeyDown={move} {...props} />
}

/** One of them. The group lays it out; `aria-checked` styles it. */
export function Radio({
  checked,
  ...props
}: Omit<React.ComponentProps<typeof Pressable>, 'look' | 'role'> & { checked: boolean }) {
  return <Pressable role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} {...props} />
}
