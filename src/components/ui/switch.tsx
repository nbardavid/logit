import { Pressable } from './pressable'

/** On or off, applied at once. */
export function Switch({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (v: boolean) => void
}) {
  return (
    <Pressable
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="bg-line-strong aria-checked:bg-foreground relative h-4.5 w-8 flex-none rounded-full transition-[background-color] duration-160 ease-out after:absolute after:top-0.5 after:left-0.5 after:size-3.5 after:rounded-full after:bg-white after:shadow-knob after:transition-transform after:duration-300 after:ease-out aria-checked:after:translate-x-3.5"
      onClick={() => onChange(!checked)}
    />
  )
}
