// What every Settings pane is laid out with: a label, a card of rows, a note. The label and
// the note start on the card's own left edge, so a pane has two axes: its cards, their text.

/** A group's label, over its card. */
export const groupTitle = 'text-label mb-2 text-xs font-medium'
export const cardClass = 'bg-background divide-y overflow-hidden rounded-lg border'
export const rowClass = 'flex min-h-11 items-center justify-between gap-6 px-4 py-2.5'
export const rowHelp = 'text-muted-foreground text-xs'
/** Under a card: what the whole group means, said once. */
export const groupFoot = 'text-faint mt-2 text-xs'
export const fieldError = 'text-critical-ink text-xs wrap-anywhere'
